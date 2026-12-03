// Testnet-only orchestration. Importing the module never signs, deploys or sends a transaction.
import { randomBytes, createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createPublicClient, createWalletClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress,
  hexToString, http, isAddress, keccak256, parseAbi, parseAbiParameters, parseSignature, stringToHex,
  verifyTypedData, zeroHash,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

export const NETWORK = 'eip155:84532';
export const ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
export const STAKE = 200_000n;
export const RESERVE = 4_000_000n;
export const DEFAULT_KEYS_PATH = '/tmp/rise-sepolia-private/keys.json';
export const DEFAULT_MANIFEST_PATH = '/tmp/rise-sepolia-private/deployment.json';
const MAX_UINT64 = (1n << 64n) - 1n;
const ARTIFACT_PATH = new URL('../out/BaseSepoliaSingleBuyerPilot.sol/BaseSepoliaSingleBuyerPilot.json', import.meta.url);
const ROLES = ['relayer', 'buyer', 'seller', 'verifier', 'quoteIssuer'];
const tokenAbi = parseAbi([
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
]);
const feeOracle = '0x420000000000000000000000000000000000000F';
const feeOracleAbi = parseAbi([
  'function getL1FeeUpperBound(uint256 txSize) view returns (uint256)',
  'function getOperatorFee(uint256 gasUsed) view returns (uint256)',
]);

const ORDER_FIELDS = [
  ['buyer', 'address'], ['seller', 'address'], ['stake', 'uint96'], ['terms', 'bytes32'], ['deadline', 'uint64'],
  ['quoteSequence', 'uint64'], ['nonce', 'bytes32'],
].map(([name, type]) => ({ name, type }));
const RECEIVE_FIELDS = [
  ['from', 'address'], ['to', 'address'], ['value', 'uint256'], ['validAfter', 'uint256'], ['validBefore', 'uint256'], ['nonce', 'bytes32'],
].map(([name, type]) => ({ name, type }));
const QUOTE_FIELDS = [
  ['execution', 'uint96'], ['verification', 'uint96'], ['network', 'uint96'], ['refund', 'uint96'], ['expiry', 'uint64'],
  ['evidence', 'bytes32'], ['sequence', 'uint64'],
].map(([name, type]) => ({ name, type }));
const REPORT_FIELDS = [
  ['job', 'bytes32'], ['buyer', 'address'], ['seller', 'address'], ['stake', 'uint96'], ['terms', 'bytes32'],
  ['passed', 'bool'], ['executionHash', 'bytes32'],
].map(([name, type]) => ({ name, type }));

const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const hash = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
const signature = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{130}$/.test(v);
const sha256 = (hex) => '0x' + createHash('sha256').update(Buffer.from(hex.slice(2), 'hex')).digest('hex');
const stringify = (o) => JSON.stringify(o, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
const orderDomain = (address) => ({ name: 'RISE Job Escrow', version: '1', chainId: baseSepolia.id, verifyingContract: address });

async function readPrivate(path) {
  if (typeof path !== 'string') throw Error('Private file path is required');
  const info = await stat(path);
  if (!info.isFile() || (info.mode & 0o077)) throw Error('Testnet private state file must have mode 0600');
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function readDeployment(path = process.env.PILOT_SEPOLIA_MANIFEST || DEFAULT_MANIFEST_PATH) {
  return readPrivate(path);
}

async function persist(path, value) {
  const file = path + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    await writeFile(file, stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(file, path);
  } finally {
    await unlink(file).catch(() => {});
  }
}

export function normalizeOrder(order) {
  if (!order || !isAddress(order.seller) || !hash(order.terms) || equal(order.terms, zeroHash) ||
      !hash(order.nonce) || equal(order.nonce, zeroHash)) throw Error('Pilot order fields are invalid');
  const deadline = uint64(order.deadline);
  const sequence = uint64(order.sequence);
  if (deadline === 0n || sequence === 0n) throw Error('Pilot deadline and sequence must be positive');
  return { seller: getAddress(order.seller), terms: order.terms, deadline, sequence, nonce: order.nonce };
}

function uint64(value) {
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) &&
      (typeof value !== 'number' || !Number.isSafeInteger(value))) throw Error('Invalid uint64');
  const n = BigInt(value);
  if (n < 0n || n > MAX_UINT64) throw Error('Invalid uint64');
  return n;
}

function orderMessage(buyer, order) {
  const { seller, terms, deadline, sequence, nonce } = normalizeOrder(order);
  return { buyer, seller, stake: STAKE, terms, deadline, quoteSequence: sequence, nonce };
}

export async function openSepolia({
  keysPath = process.env.PILOT_SEPOLIA_KEYS || DEFAULT_KEYS_PATH,
  rpcUrl = process.env.PILOT_SEPOLIA_RPC || 'https://sepolia.base.org',
  artifactPath = ARTIFACT_PATH,
} = {}) {
  const url = new URL(rpcUrl);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Use a dedicated HTTPS Base Sepolia RPC');
  const client = createPublicClient({ chain: baseSepolia, transport: http(url.href, { retryCount: 1, timeout: 15000 }) });
  async function assertChain() {
    if (await client.getChainId() !== baseSepolia.id) throw Error('RPC is not Base Sepolia, refusing the operation');
  }
  await assertChain();

  const keys = await readPrivate(keysPath);
  const accounts = Object.fromEntries(ROLES.map((role) => {
    if (!hash(keys[role])) throw Error('Missing testnet account role: ' + role);
    return [role, privateKeyToAccount(keys[role])];
  }));
  const addresses = Object.fromEntries(ROLES.map((role) => [role, accounts[role].address]));
  if (new Set(Object.values(addresses).map((value) => value.toLowerCase())).size !== ROLES.length) {
    throw Error('Generate distinct testnet-only account keys for each role');
  }

  const wallet = createWalletClient({ account: accounts.relayer, chain: baseSepolia, transport: http(url.href, { retryCount: 0, timeout: 12000 }) });
  const artifact = JSON.parse(await readFile(artifactPath, 'utf8'));
  if (!Array.isArray(artifact.abi) || !/^0x(?:[0-9a-f]{2})+$/i.test(artifact.bytecode?.object ?? '') ||
      !artifact.abi.some((item) => item.type === 'function' && item.name === 'fundPilot')) {
    throw Error('Expected the compiled BaseSepoliaSingleBuyerPilot Foundry artifact');
  }
  const bytecode = artifact.bytecode.object;
  const abi = artifact.abi;
  const runtime = artifact.deployedBytecode?.object;
  const immutableReferences = Object.values(artifact.deployedBytecode?.immutableReferences ?? {}).flat();
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(runtime ?? '') || !immutableReferences.length ||
      Object.keys(artifact.deployedBytecode.linkReferences ?? {}).length) throw Error('Pinned Sepolia runtime artifact required');
  const runtimeSize = (runtime.length - 2) / 2;
  function maskImmutables(code) {
    if (typeof code !== 'string' || code.length !== runtime.length) return null;
    const copy = Buffer.from(code.slice(2), 'hex');
    for (const { start, length } of immutableReferences) {
      if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length <= 0 ||
          start + length > runtimeSize) throw Error('Invalid immutable reference in Foundry artifact');
      copy.fill(0, start, start + length);
    }
    return copy;
  }
  const expectedRuntime = maskImmutables(runtime);
  const constructor = [addresses.relayer, addresses.relayer, addresses.verifier, addresses.quoteIssuer, addresses.buyer];
  const token = (functionName, args) => client.readContract({ address: ASSET, abi: tokenAbi, functionName, args });
  const read = (manifest, functionName, args) => client.readContract({ address: manifest.address, abi, functionName, args });

  async function tokenDomain() {
    const [name, version, separator, decimals] = await Promise.all(
      ['name', 'version', 'DOMAIN_SEPARATOR', 'decimals'].map((fn) => token(fn)),
    );
    const domain = { name, version, chainId: baseSepolia.id, verifyingContract: ASSET };
    const typeHash = keccak256(stringToHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'));
    const expected = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,bytes32,bytes32,uint256,address'), [
      typeHash, keccak256(stringToHex(name)), keccak256(stringToHex(version)), BigInt(baseSepolia.id), ASSET,
    ]));
    if (decimals !== 6 || !equal(expected, separator)) throw Error('Circle test USDC domain mismatch');
    return domain;
  }

  async function receipt(txHash) {
    if (!hash(txHash)) throw Error('Transaction hash required');
    await assertChain();
    try {
      const [tx, latestFinalized] = await Promise.all([
        client.getTransactionReceipt({ hash: txHash }), client.getBlock({ blockTag: 'finalized' }),
      ]);
      if (tx.status !== 'success') throw Error('Testnet transaction reverted: ' + txHash);
      if (tx.blockNumber > latestFinalized.number) return null;
      const minedBlock = await client.getBlock({ blockNumber: tx.blockNumber });
      if (!equal(minedBlock.hash, tx.blockHash)) throw Error('Noncanonical Base Sepolia receipt: ' + txHash);
      return tx;
    } catch (error) {
      if (error.name === 'TransactionReceiptNotFoundError') return null;
      throw error;
    }
  }

  async function included(txHash) {
    const tx = await client.waitForTransactionReceipt({ hash: txHash, timeout: 45_000 });
    if (tx.status !== 'success' || !equal(tx.transactionHash, txHash)) throw Error('Testnet transaction did not succeed: ' + txHash);
    return tx;
  }

  async function status() {
    await assertChain();
    const [ethWei, testUsdcAtomic, buyerUsdcAtomic] = await Promise.all([
      client.getBalance({ address: addresses.relayer }), token('balanceOf', [addresses.relayer]), token('balanceOf', [addresses.buyer]),
    ]);
    return { label: 'SANDBOX', network: NETWORK, faucetRecipient: addresses.relayer, ethWei, testUsdcAtomic, buyerUsdcAtomic };
  }

  async function estimateDeploy() {
    await assertChain();
    const data = encodeDeployData({ abi, bytecode, args: constructor });
    const [estimatedGas, fees, balanceWei] = await Promise.all([
      client.estimateGas({ account: addresses.relayer, data }),
      client.estimateFeesPerGas({ type: 'eip1559' }),
      client.getBalance({ address: addresses.relayer }),
    ]);
    const gas = (estimatedGas * 3n + 1n) / 2n;
    const [l1FeeUpperWei, operatorFeeWei] = await Promise.all([
      // RLP framing, chain ID, gas fields, nonce and signature are not in the deployment calldata.
      client.readContract({ address: feeOracle, abi: feeOracleAbi, functionName: 'getL1FeeUpperBound',
        args: [BigInt((data.length - 2) / 2 + 256)] }),
      client.readContract({ address: feeOracle, abi: feeOracleAbi, functionName: 'getOperatorFee', args: [gas] }),
    ]);
    const snapshotMaxDebitWei = gas * fees.maxFeePerGas + l1FeeUpperWei + operatorFeeWei;
    return { label: 'SANDBOX', network: NETWORK, estimatedGas, gas,
      maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      l1FeeUpperWei, operatorFeeWei, balanceWei, snapshotMaxDebitWei,
      deployAffordable: balanceWei > snapshotMaxDebitWei };
  }

  async function verifyDeployment(manifest) {
    await assertChain();
    if (!manifest || manifest.label !== 'SANDBOX' || manifest.network !== NETWORK || !equal(manifest.asset, ASSET) ||
        !isAddress(manifest.address) || !hash(manifest.runtimeHash) || !hash(manifest.deploymentTx)) {
      throw Error('Pinned Base Sepolia test deployment required');
    }
    const [code, controller, treasury, verifier, costProvider, buyer, asset, reserve, stake] = await Promise.all([
      client.getBytecode({ address: manifest.address }),
      ...['controller', 'treasury', 'verifier', 'costProvider', 'pilotBuyer', 'asset', 'reserve', 'tableLimit']
        .map((fn) => read(manifest, fn)),
    ]);
    const actualRuntime = maskImmutables(code);
    if (!actualRuntime?.equals(expectedRuntime) || !equal(sha256(code), manifest.runtimeHash) || !equal(controller, constructor[0]) ||
        !equal(treasury, constructor[1]) || !equal(verifier, constructor[2]) || !equal(costProvider, constructor[3]) ||
        !equal(buyer, constructor[4]) || !equal(asset, ASSET) || !equal(reserve, manifest.reserve) || stake !== STAKE) {
      throw Error('Base Sepolia deployment does not match pinned test runtime and roles');
    }
    return manifest;
  }

  async function submit(manifest, functionName, args) {
    await verifyDeployment(manifest);
    const { request } = await client.simulateContract({ address: manifest.address, abi, functionName, account: accounts.relayer, args });
    return wallet.writeContract(request);
  }

  async function inspect(manifest) {
    await verifyDeployment(manifest);
    const [block, sequence, costExpires, admission, pilotUsed, settledJobs, buyerUsdcAtomic, reserveUsdcAtomic] = await Promise.all([
      client.getBlock(), read(manifest, 'quoteSequence'), read(manifest, 'costExpires'),
      read(manifest, 'checkAdmission', [addresses.buyer, STAKE]), read(manifest, 'pilotUsed'),
      read(manifest, 'settledJobCount'), token('balanceOf', [addresses.buyer]), token('balanceOf', [manifest.reserve]),
    ]);
    const [reason, limit, requested] = admission;
    return { now: block.timestamp, sequence, costExpires, pilotUsed, settledJobs, buyerUsdcAtomic, reserveUsdcAtomic,
      allowed: reason === zeroHash && buyerUsdcAtomic >= STAKE,
      reason: reason === zeroHash ? (buyerUsdcAtomic >= STAKE ? null : 'test_buyer_unfunded') : hexToString(reason, { size: 32 }).replace(/\u0000+$/, ''),
      limit, requested };
  }

  async function jobId(manifest, order) {
    await verifyDeployment(manifest);
    return read(manifest, 'pilotJobId', [normalizeOrder(order)]);
  }

  async function signBuyer(manifest, order, depositWindow = {}) {
    const normalized = normalizeOrder(order);
    const current = await inspect(manifest);
    if (!current.allowed || normalized.sequence !== current.sequence) throw Error('Testnet pilot is not accepting this order');
    const validAfter = uint64(depositWindow.validAfter ?? (current.now - 1n));
    const validBefore = uint64(depositWindow.validBefore ?? normalized.deadline);
    if (validAfter >= current.now || validBefore <= current.now || validBefore > normalized.deadline ||
        normalized.deadline > current.costExpires) throw Error('Invalid pilot authorization window');
    const options = {
      domain: orderDomain(manifest.address), primaryType: 'PilotOrder', types: { PilotOrder: ORDER_FIELDS },
      message: orderMessage(addresses.buyer, normalized),
    };
    const consent = await accounts.buyer.signTypedData(options);
    const id = await jobId(manifest, normalized);
    const signature = await accounts.buyer.signTypedData({
      domain: await tokenDomain(), primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: RECEIVE_FIELDS },
      message: { from: addresses.buyer, to: manifest.address, value: STAKE, validAfter, validBefore, nonce: id },
    });
    const { v, yParity, r, s } = parseSignature(signature);
    return { jobId: id, consent, deposit: { validAfter, validBefore, v: Number(v ?? (27 + yParity)), r, s } };
  }

  async function fund(manifest, order, consent, deposit) {
    const normalized = normalizeOrder(order);
    const id = await jobId(manifest, normalized);
    if (!signature(consent) || !deposit || ![27, 28].includes(deposit.v) || !hash(deposit.r) || !hash(deposit.s)) {
      throw Error('Missing or malformed escrow-only buyer signatures');
    }
    const verified = await verifyTypedData({
      address: addresses.buyer, signature: consent,
      domain: orderDomain(manifest.address), primaryType: 'PilotOrder', types: { PilotOrder: ORDER_FIELDS },
      message: orderMessage(addresses.buyer, normalized),
    });
    if (!verified) throw Error('Pilot order consent does not match the designated signer');
    const validAfter = uint64(deposit.validAfter);
    const validBefore = uint64(deposit.validBefore);
    const packed = deposit.r + deposit.s.slice(2) + deposit.v.toString(16);
    if (!await verifyTypedData({
      address: addresses.buyer, signature: packed,
      domain: await tokenDomain(), primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: RECEIVE_FIELDS },
      message: { from: addresses.buyer, to: manifest.address, value: STAKE, validAfter, validBefore, nonce: id },
    })) throw Error('Test USDC authorization is invalid for this escrow and order');
    return submit(manifest, 'fundPilot', [normalized, consent, { validAfter, validBefore, v: deposit.v, r: deposit.r, s: deposit.s }]);
  }

  async function settle(manifest, id, executionHash) {
    if (!hash(id) || !hash(executionHash) || equal(executionHash, zeroHash)) throw Error('Job and execution hashes required');
    await verifyDeployment(manifest);
    const [seller, terms] = await read(manifest, 'orders', [id]);
    if (!equal(seller, addresses.seller) || !hash(terms) || equal(terms, zeroHash)) throw Error('Pilot order is not open for the expected test seller');
    const report = await accounts.verifier.signTypedData({
      domain: orderDomain(manifest.address), primaryType: 'Report', types: { Report: REPORT_FIELDS },
      message: { job: id, buyer: addresses.buyer, seller, stake: STAKE, terms, passed: true, executionHash },
    });
    return { hash: await submit(manifest, 'settle', [id, true, executionHash, report]), report };
  }

  async function deployPilot({ manifestPath = process.env.PILOT_SEPOLIA_MANIFEST || DEFAULT_MANIFEST_PATH } = {}) {
    await assertChain();
    const file = resolve(manifestPath);
    const dir = dirname(file);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const lockPath = file + '.lock';
    const lock = await open(lockPath, 'wx', 0o600);
    try {
      let m;
      try { m = await readDeployment(file); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const balance = await status();
        if (balance.ethWei === 0n || balance.testUsdcAtomic < RESERVE + STAKE) {
          throw Error('Testnet faucet assets required: ' + stringify(balance));
        }
        await tokenDomain();
        const deploymentEstimate = await estimateDeploy();
        console.log('SANDBOX deployment fee preflight ' + stringify(deploymentEstimate));
        if (!deploymentEstimate.deployAffordable) throw Error('Insufficient test ETH for buffered deployment');
        const { gas, maxFeePerGas, maxPriorityFeePerGas } = deploymentEstimate;
        const tx = await wallet.deployContract({ abi, bytecode, args: constructor, gas, maxFeePerGas, maxPriorityFeePerGas });
        m = { label: 'SANDBOX', network: NETWORK, asset: ASSET, deploymentTx: tx, deploymentEstimate, steps: {} };
        await persist(file, m);
      }
      if (m.label !== 'SANDBOX' || m.network !== NETWORK || !equal(m.asset, ASSET) ||
          !hash(m.deploymentTx) || typeof m.steps !== 'object' || !m.steps) throw Error('Wrong private testnet deployment state');
      if (!m.address) {
        const deploymentReceipt = await included(m.deploymentTx);
        if (!isAddress(deploymentReceipt.contractAddress)) throw Error('Pilot deployment has no contract address');
        m.address = deploymentReceipt.contractAddress;
        const code = await client.getBytecode({ address: m.address });
        if (!code) throw Error('Deployment runtime missing');
        m.runtimeHash = sha256(code);
        m.reserve = await read(m, 'reserve');
        await persist(file, m);
      }
      await verifyDeployment(m);
      if (await read(m, 'pilotUsed')) return m;
      async function step(name, send) {
        if (!m.steps[name]) {
          m.steps[name] = await send();
          await persist(file, m);
        }
        return included(m.steps[name]);
      }
      async function topUp(destination, target) {
        const balance = await token('balanceOf', [destination]);
        if (balance >= target) throw Error('Pilot test account is already funded unexpectedly');
        const { request, result } = await client.simulateContract({
          address: ASSET, abi: tokenAbi, functionName: 'transfer', account: accounts.relayer,
          args: [destination, target - balance],
        });
        if (result !== true) throw Error('Test USDC transfer preflight failed');
        return wallet.writeContract(request);
      }
      await step('buyerFunding', () => topUp(addresses.buyer, STAKE));
      await step('reserveFunding', () => topUp(m.reserve, RESERVE));
      const block = await client.getBlock();
      const expiry = await read(m, 'costExpires');
      if (expiry <= block.timestamp + 120n) {
        const sequence = await read(m, 'quoteSequence') + 1n;
        await step('costQuote_' + sequence, async () => {
          const message = { execution: 1000n, verification: 1000n, network: 1000n, refund: 1000n,
            expiry: block.timestamp + 3600n, evidence: await read(m, 'COST_TERMS_HASH'), sequence };
          const proof = await accounts.quoteIssuer.signTypedData({
            domain: orderDomain(m.address), primaryType: 'CostQuote', types: { CostQuote: QUOTE_FIELDS }, message,
          });
          return submit(m, 'submitCostQuote', [...QUOTE_FIELDS.map(({ name }) => message[name]), proof]);
        });
      }
      await step('unpause', () => submit(m, 'pauseAll', [false]));
      const readiness = await inspect(m);
      if (!readiness.allowed) throw Error('Testnet pilot is not ready: ' + readiness.reason);
      return m;
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  }

  return { addresses, publicClient: client, status, estimateDeploy, verifyDeployment, inspect, jobId, signBuyer, fund, settle, receipt,
    included, deployPilot, readContract: read, abi, asset: ASSET, stake: STAKE, network: NETWORK };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const operation = process.argv[2] ?? 'status';
    if (!['status', 'estimate-deploy', 'deploy'].includes(operation)) throw Error('Use status, estimate-deploy or deploy on Base Sepolia');
    const chain = await openSepolia();
    console.log(stringify(operation === 'deploy' ? await chain.deployPilot() :
      operation === 'estimate-deploy' ? await chain.estimateDeploy() : await chain.status()));
  } catch (error) {
    // Avoid propagating RPC transport errors containing credential-bearing URLs.
    const message = String(error.shortMessage ?? error.message).split('\n')[0].replace(/https:\/\/[^\s'",)]+/g, '[RPC]');
    console.error('SANDBOX pilot: ' + message);
    process.exitCode = 1;
  }
}
