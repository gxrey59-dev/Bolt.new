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
import { ASSET, DEFAULT_KEYS_PATH, LEGACY_PROFILE, NETWORK, rehearsalProfile, rehearsalSettings } from './profile.mjs';

export { NETWORK, ASSET, DEFAULT_KEYS_PATH };
export const STAKE = 200_000n;
export const RESERVE = 4_000_000n;
export const DEFAULT_MANIFEST_PATH = '/tmp/rise-sepolia-private/deployment.json';
const MAX_UINT64 = (1n << 64n) - 1n;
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
const reserveAbi = parseAbi(['function returnReserve(uint256)']);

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

export async function readDeployment(path = rehearsalSettings().manifestPath) {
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

function orderMessage(buyer, order, stake) {
  const { seller, terms, deadline, sequence, nonce } = normalizeOrder(order);
  return { buyer, seller, stake, terms, deadline, quoteSequence: sequence, nonce };
}

export async function openSepolia({
  settings = rehearsalSettings(),
  keysPath = settings.keysPath,
  rpcUrl = process.env.PILOT_SEPOLIA_RPC || 'https://sepolia.base.org',
  artifactPath = settings.artifactPath,
} = {}) {
  const profile = rehearsalProfile(settings.profile.name, settings.profile.outcome);
  const { stake, reserve: reserveTarget, fee, feeBps, feeFloor, measurement, name: profileName, outcome } = profile;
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
      !artifact.abi.some((item) => item.type === 'function' && item.name === 'fundPilot') ||
      artifact.abi.some((item) => item.type === 'function' && /batch/i.test(item.name)) ||
      artifact.abi.find((item) => item.type === 'constructor')?.inputs?.length !== (measurement ? 10 : 5)) {
    throw Error('Expected the compiled single-job Foundry artifact for the Sepolia profile');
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
  if (measurement) constructor.push(BigInt(baseSepolia.id), ASSET, stake, feeBps, feeFloor);
  const token = (functionName, args) => client.readContract({ address: ASSET, abi: tokenAbi, functionName, args });
  const read = (manifest, functionName, args) => client.readContract({ address: manifest.address, abi, functionName, args });

  // Write the deterministic transaction hash to the caller's private journal before RPC submission.
  // Never auto-resubmit an unresolved attempt at a fresh nonce if the response is lost.
  async function send({ to, data, ...feeFields }, checkpoint) {
    await assertChain();
    const request = await wallet.prepareTransactionRequest({ ...(to ? { to } : {}), data, ...feeFields });
    const serializedTransaction = await accounts.relayer.signTransaction(request);
    const txHash = keccak256(serializedTransaction);
    await checkpoint?.(txHash);
    try {
      const reported = await wallet.sendRawTransaction({ serializedTransaction });
      if (!equal(reported, txHash)) throw Error('Different hash from RPC');
    } catch {
      // The journal is the authority for recovery. Never expose signed bytes or raw upstream errors.
      throw Error('Sepolia submission needs receipt recovery for ' + txHash);
    }
    return txHash;
  }

  async function sendCall(address, contractAbi, functionName, args, checkpoint) {
    const { result } = await client.simulateContract({
      address, abi: contractAbi, functionName, account: accounts.relayer, args,
    });
    if (result === false) throw Error('Sepolia transfer preflight failed');
    return send({ to: address, data: encodeFunctionData({ abi: contractAbi, functionName, args }) }, checkpoint);
  }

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
    return {
      label: 'SANDBOX', network: NETWORK, profile: profileName, outcome, faucetRecipient: addresses.relayer,
      ethWei, testUsdcAtomic, buyerUsdcAtomic, minimumStakeAtomic: stake, feeFloorAtomic: feeFloor,
      totalReserveTargetAtomic: reserveTarget,
    };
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
        !isAddress(manifest.address) || !hash(manifest.runtimeHash) || !hash(manifest.deploymentTx) ||
        (manifest.profile ?? LEGACY_PROFILE) !== profileName || (manifest.outcome ?? 'pass') !== outcome) {
      throw Error('Pinned Base Sepolia test deployment required');
    }
    const [
      code, controller, treasury, verifier, costProvider, buyer, asset, reserve, table, daily,
      minimumStake, deployedFeeBps, deployedFee, deployedFeeFloor,
    ] = await Promise.all([
      client.getBytecode({ address: manifest.address }),
      ...['controller', 'treasury', 'verifier', 'costProvider', 'pilotBuyer', 'asset', 'reserve', 'tableLimit',
        'dailyWalletLimit', 'MINIMUM_STAKE', 'FEE_BPS']
        .map((fn) => read(manifest, fn)),
      read(manifest, 'fee', [stake]),
      measurement ? read(manifest, 'FEE_FLOOR') : 0n,
    ]);
    const actualRuntime = maskImmutables(code);
    if (!actualRuntime?.equals(expectedRuntime) || !equal(sha256(code), manifest.runtimeHash) || !equal(controller, constructor[0]) ||
        !equal(treasury, constructor[1]) || !equal(verifier, constructor[2]) || !equal(costProvider, constructor[3]) ||
        !equal(buyer, constructor[4]) || !equal(asset, ASSET) || !equal(reserve, manifest.reserve) ||
        table !== stake || daily !== stake || BigInt(minimumStake) !== stake ||
        Number(deployedFeeBps) !== feeBps || deployedFee !== fee || BigInt(deployedFeeFloor) !== feeFloor) {
      throw Error('Base Sepolia deployment does not match pinned test runtime and roles');
    }
    return manifest;
  }

  async function submit(manifest, functionName, args, checkpoint) {
    await verifyDeployment(manifest);
    return sendCall(manifest.address, abi, functionName, args, checkpoint);
  }

  async function inspect(manifest) {
    await verifyDeployment(manifest);
    const [block, sequence, costExpires, admission, pilotUsed, settledJobs, buyerUsdcAtomic, reserveUsdcAtomic] = await Promise.all([
      client.getBlock(), read(manifest, 'quoteSequence'), read(manifest, 'costExpires'),
      read(manifest, 'checkAdmission', [addresses.buyer, stake]), read(manifest, 'pilotUsed'),
      read(manifest, 'settledJobCount'), token('balanceOf', [addresses.buyer]), token('balanceOf', [manifest.reserve]),
    ]);
    const [reason, limit, requested] = admission;
    return { now: block.timestamp, sequence, costExpires, pilotUsed, settledJobs, buyerUsdcAtomic, reserveUsdcAtomic,
      allowed: reason === zeroHash && buyerUsdcAtomic >= stake,
      reason: reason === zeroHash ? (buyerUsdcAtomic >= stake ? null : 'test_buyer_unfunded') : hexToString(reason, { size: 32 }).replace(/\u0000+$/, ''),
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
      message: orderMessage(addresses.buyer, normalized, stake),
    };
    const consent = await accounts.buyer.signTypedData(options);
    const id = await jobId(manifest, normalized);
    const signature = await accounts.buyer.signTypedData({
      domain: await tokenDomain(), primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: RECEIVE_FIELDS },
      message: { from: addresses.buyer, to: manifest.address, value: stake, validAfter, validBefore, nonce: id },
    });
    const { v, yParity, r, s } = parseSignature(signature);
    return { jobId: id, consent, deposit: { validAfter, validBefore, v: Number(v ?? (27 + yParity)), r, s } };
  }

  async function fund(manifest, order, consent, deposit, checkpoint) {
    const normalized = normalizeOrder(order);
    const id = await jobId(manifest, normalized);
    if (!signature(consent) || !deposit || ![27, 28].includes(deposit.v) || !hash(deposit.r) || !hash(deposit.s)) {
      throw Error('Missing or malformed escrow-only buyer signatures');
    }
    const verified = await verifyTypedData({
      address: addresses.buyer, signature: consent,
      domain: orderDomain(manifest.address), primaryType: 'PilotOrder', types: { PilotOrder: ORDER_FIELDS },
      message: orderMessage(addresses.buyer, normalized, stake),
    });
    if (!verified) throw Error('Pilot order consent does not match the designated signer');
    const validAfter = uint64(deposit.validAfter);
    const validBefore = uint64(deposit.validBefore);
    const packed = deposit.r + deposit.s.slice(2) + deposit.v.toString(16);
    if (!await verifyTypedData({
      address: addresses.buyer, signature: packed,
      domain: await tokenDomain(), primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: RECEIVE_FIELDS },
      message: { from: addresses.buyer, to: manifest.address, value: stake, validAfter, validBefore, nonce: id },
    })) throw Error('Test USDC authorization is invalid for this escrow and order');
    return submit(manifest, 'fundPilot', [normalized, consent, { validAfter, validBefore, v: deposit.v, r: deposit.r, s: deposit.s }],
      checkpoint);
  }

  async function settle(manifest, id, executionHash, checkpoint) {
    if (!hash(id) || !hash(executionHash) || equal(executionHash, zeroHash)) throw Error('Job and execution hashes required');
    await verifyDeployment(manifest);
    const [seller, terms] = await read(manifest, 'orders', [id]);
    if (!equal(seller, addresses.seller) || !hash(terms) || equal(terms, zeroHash)) throw Error('Pilot order is not open for the expected test seller');
    const passed = outcome === 'pass';
    const report = await accounts.verifier.signTypedData({
      domain: orderDomain(manifest.address), primaryType: 'Report', types: { Report: REPORT_FIELDS },
      message: { job: id, buyer: addresses.buyer, seller, stake, terms, passed, executionHash },
    });
    return { hash: await submit(manifest, 'settle', [id, passed, executionHash, report],
      txHash => checkpoint?.({ hash: txHash, report })), report };
  }

  async function deployPilot({ manifestPath = settings.manifestPath } = {}) {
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
        const shortfall = balance.buyerUsdcAtomic >= stake ? 0n : stake - balance.buyerUsdcAtomic;
        if (balance.ethWei === 0n || balance.testUsdcAtomic < reserveTarget + shortfall) {
          throw Error('Testnet faucet assets required: ' + stringify(balance));
        }
        await tokenDomain();
        const deploymentEstimate = await estimateDeploy();
        console.log('SANDBOX deployment fee preflight ' + stringify(deploymentEstimate));
        if (!deploymentEstimate.deployAffordable) throw Error('Insufficient test ETH for buffered deployment');
        const { gas, maxFeePerGas, maxPriorityFeePerGas } = deploymentEstimate;
        const data = encodeDeployData({ abi, bytecode, args: constructor });
        await send({ data, gas, maxFeePerGas, maxPriorityFeePerGas }, async txHash => {
          m = { label: 'SANDBOX', network: NETWORK, profile: profileName, outcome, asset: ASSET,
            deploymentTx: txHash, deploymentEstimate, steps: {} };
          await persist(file, m);
        });
      }
      if (m.label !== 'SANDBOX' || m.network !== NETWORK || !equal(m.asset, ASSET) ||
          !hash(m.deploymentTx) || (m.profile ?? LEGACY_PROFILE) !== profileName || (m.outcome ?? 'pass') !== outcome ||
          typeof m.steps !== 'object' || !m.steps) throw Error('Wrong private testnet deployment state');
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
          const checkpoint = async txHash => { m.steps[name] = txHash; await persist(file, m); };
          const txHash = await send(checkpoint);
          if (!m.steps[name]) await checkpoint(txHash ?? 'already_satisfied');
        }
        if (m.steps[name] !== 'already_satisfied') return included(m.steps[name]);
      }
      async function topUp(destination, target, checkpoint) {
        const balance = await token('balanceOf', [destination]);
        if (balance >= target) return null;
        return sendCall(ASSET, tokenAbi, 'transfer', [destination, target - balance], checkpoint);
      }
      await step('buyerFunding', checkpoint => topUp(addresses.buyer, stake, checkpoint));
      await step('reserveFunding', checkpoint => topUp(m.reserve, reserveTarget, checkpoint));
      const block = await client.getBlock();
      const expiry = await read(m, 'costExpires');
      if (expiry <= block.timestamp + 120n) {
        const sequence = await read(m, 'quoteSequence') + 1n;
        await step('costQuote_' + sequence, async checkpoint => {
          const message = { execution: 1000n, verification: 1000n, network: 1000n, refund: 1000n,
            expiry: block.timestamp + 3600n, evidence: await read(m, 'COST_TERMS_HASH'), sequence };
          const proof = await accounts.quoteIssuer.signTypedData({
            domain: orderDomain(m.address), primaryType: 'CostQuote', types: { CostQuote: QUOTE_FIELDS }, message,
          });
          return submit(m, 'submitCostQuote', [...QUOTE_FIELDS.map(({ name }) => message[name]), proof], checkpoint);
        });
      }
      await step('unpause', async checkpoint => await read(m, 'paused') ? submit(m, 'pauseAll', [false], checkpoint) : null);
      const readiness = await inspect(m);
      if (!readiness.allowed) throw Error('Testnet pilot is not ready: ' + readiness.reason);
      return m;
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  }

  async function releaseReserve({ manifestPath = settings.manifestPath } = {}) {
    if (!measurement) throw Error('Release is only for the completed measurement rehearsal test reserve');
    const lock = await open(manifestPath + '.lock', 'wx', 0o600);
    try {
      const manifest = await readDeployment(manifestPath);
      await verifyDeployment(manifest);
      if (!await read(manifest, 'pilotUsed') || await read(manifest, 'outstanding') !== 0n ||
          await token('balanceOf', [manifest.address]) !== 0n) throw Error('Only a fully closed rehearsal can return its test reserve');
      if (!manifest.steps.reserveReleasePause && !await read(manifest, 'paused')) {
        await submit(manifest, 'pauseAll', [true], async txHash => {
          manifest.steps.reserveReleasePause = txHash;
          await persist(manifestPath, manifest);
        });
      }
      if (manifest.steps.reserveReleasePause) await included(manifest.steps.reserveReleasePause);
      const before = await token('balanceOf', [manifest.reserve]);
      if (before > 0n && !manifest.steps.reserveRelease) {
        await sendCall(manifest.reserve, reserveAbi, 'returnReserve', [before], async txHash => {
          manifest.steps.reserveRelease = txHash;
          await persist(manifestPath, manifest);
        });
      }
      if (manifest.steps.reserveRelease) await included(manifest.steps.reserveRelease);
      const after = await token('balanceOf', [manifest.reserve]);
      if (after !== 0n) throw Error('Test reserve release verified with a nonzero remaining balance');
      return { label: 'SANDBOX', network: NETWORK, address: manifest.address, reserve: manifest.reserve,
        transaction: manifest.steps.reserveRelease ?? null, beforeAtomic: before, afterAtomic: after };
    } finally {
      await lock.close();
      await unlink(manifestPath + '.lock');
    }
  }

  const describe = () => ({
    label: 'SANDBOX', network: NETWORK, source: 'wallet-policy/src/' + profile.contract + '.sol', profile: profileName,
    outcome, asset: ASSET, constructorArgs: constructor, minimumStakeAtomic: stake, feeFloorAtomic: feeFloor, feeBps,
    feeForPilotAtomic: fee, reserveTargetAtomic: reserveTarget,
  });
  return { addresses, publicClient: client, status, describe, estimateDeploy, verifyDeployment, inspect, jobId, signBuyer, fund,
    settle, receipt, included, deployPilot, releaseReserve, readContract: read, abi, asset: ASSET, stake, profile, network: NETWORK };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const operation = process.argv[2] ?? 'status';
    if (!['status', 'describe', 'estimate-deploy', 'deploy', 'release-reserve'].includes(operation)) {
      throw Error('Use status, describe, estimate-deploy, deploy or release-reserve on Base Sepolia');
    }
    const chain = await openSepolia();
    const action = {
      status: chain.status, describe: chain.describe, 'estimate-deploy': chain.estimateDeploy,
      deploy: chain.deployPilot, 'release-reserve': chain.releaseReserve,
    };
    console.log(stringify(await action[operation]()));
  } catch (error) {
    // Avoid propagating RPC transport errors containing credential-bearing URLs.
    const message = String(error.shortMessage ?? error.message).split('\n')[0].replace(/https:\/\/[^\s'",)]+/g, '[RPC]');
    console.error('SANDBOX pilot: ' + message);
    process.exitCode = 1;
  }
}
