import { createHash } from 'node:crypto';
import { keccak256, parseAbi, stringToHex, verifyMessage } from 'viem';

export const CHAIN_ID = 8453;
export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const LIVE_MANIFEST = 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/manifest';
export const MIN_RESERVE_ATOMIC = 1_000_000n;
export const SEED_WEI = 2_000_000_000_000_000n;
export const MEASUREMENT_STAKE = 440_000n;
export const MEASUREMENT_FEE = 20_000n;
const ZERO = '0x' + '0'.repeat(40);
const USDC_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);
const ESCROW_ABI = parseAbi([
  'function controller() view returns (address)', 'function treasury() view returns (address)',
  'function asset() view returns (address)', 'function reserve() view returns (address)',
  'function tableLimit() view returns (uint256)', 'function dailyWalletLimit() view returns (uint256)',
  'function MINIMUM_STAKE() view returns (uint256)', 'function FEE_BPS() view returns (uint256)',
  'function fee(uint96) view returns (uint256)', 'function outstanding() view returns (uint256)',
  'function paused() view returns (bool)', 'function laneHeld(uint8) view returns (bool)',
  'function costBound() view returns (uint256)', 'function costExpires() view returns (uint64)',
  'function costEvidence() view returns (bytes32)',
]);

export const eqHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
export function locked(reason) {
  const error = new Error(reason);
  error.code = 'FLYWHEEL_LOCKED';
  throw error;
}
export function quantity(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value)) locked('Invalid decimal atomic quantity');
  const n = BigInt(value);
  if (n >= 1n << 256n) locked('Atomic quantity overflow');
  return n;
}
export function address(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{40}$/i.test(value) || eqHex(value, ZERO)) locked('Invalid Base address');
  return value.toLowerCase();
}
export function hash(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/i.test(value) || /^0x0{64}$/i.test(value)) locked('Invalid evidence hash');
  return value.toLowerCase();
}
export function second(value) {
  if (!Number.isSafeInteger(value) || value <= 0) locked('Invalid evidence timestamp');
  return value;
}
const authSig = v => typeof v === 'string' && /^0x[0-9a-f]{130}$/i.test(v);

export function normalizePolicy(input) {
  if (!input || input.chainId !== CHAIN_ID || !authSig(input.signature)) locked('Signed Rey flywheel policy required');
  const policy = {
    version: 'RISE-BASE-GAS-FLYWHEEL-V1', chainId: CHAIN_ID,
    escrow: address(input.escrow), runtimeSha256: hash(input.runtimeSha256),
    controller: address(input.controller), treasury: address(input.treasury),
    evidenceSigner: address(input.evidenceSigner), bootstrapTx: hash(input.bootstrapTx),
    maxSwapAtomic: quantity(input.maxSwapAtomic).toString(),
    maxSwapGasWei: quantity(input.maxSwapGasWei).toString(),
    maxBalanceWei: quantity(input.maxBalanceWei).toString(),
    refillBelowWei: quantity(input.refillBelowWei).toString(),
    maxSlippageBps: input.maxSlippageBps, maxPriceDeviationBps: input.maxPriceDeviationBps,
    validFrom: second(input.validFrom), validUntil: second(input.validUntil),
  };
  if (policy.controller === policy.treasury || [policy.controller, policy.treasury, policy.escrow].includes(policy.evidenceSigner)) {
    locked('Treasury operator and independent fee evidence signer must be separate');
  }
  if (BigInt(policy.maxSwapAtomic) < MIN_RESERVE_ATOMIC || BigInt(policy.maxBalanceWei) > SEED_WEI ||
      BigInt(policy.refillBelowWei) <= BigInt(policy.maxSwapGasWei) || BigInt(policy.refillBelowWei) >= BigInt(policy.maxBalanceWei) ||
      BigInt(policy.maxSwapGasWei) === 0n || policy.validFrom >= policy.validUntil ||
      !Number.isInteger(policy.maxSlippageBps) || policy.maxSlippageBps < 1 || policy.maxSlippageBps > 100 ||
      !Number.isInteger(policy.maxPriceDeviationBps) || policy.maxPriceDeviationBps < 1 ||
      policy.maxPriceDeviationBps > 300) locked('Flywheel limits are unsafe or incomplete');
  return { policy, signature: input.signature };
}

export function policyMessage(policy) {
  return 'RISE treasury approval — signed once; one-time bootstrap, Base 8453 only, no automatic human top-ups\n' + JSON.stringify(policy);
}

function requireOpenManifest(raw, policy, digest) {
  const live = raw?.verifiedJobs;
  const flywheel = live?.gasFlywheel;
  const starter = live?.starterProfile;
  if (live?.admission !== 'open' || live.chainId !== CHAIN_ID ||
      !eqHex(live.asset, BASE_USDC) || !eqHex(live.escrowWallet, policy.escrow) ||
      live.minimumStakeAtomic !== MEASUREMENT_STAKE.toString() || live.feeBps !== 250 ||
      live.feeFloorAtomic !== MEASUREMENT_FEE.toString() || live.strictPositiveMargin !== true ||
      live.reserveMultiple !== 20 || live.concentrationWindowSeconds !== 2_592_000 ||
      !live.paymentInstructions || starter?.status !== 'active' || flywheel?.status !== 'enabled' ||
      flywheel.thresholdAtomic !== MIN_RESERVE_ATOMIC.toString() || !eqHex(flywheel.policyDigest, digest)) {
    locked('Live mainnet release gate is closed, unbound, or disagrees with the signed policy');
  }
  const marketBound = quantity(live.costUpperBoundAtomic);
  if (marketBound <= 0n || marketBound >= MEASUREMENT_FEE) locked('Live cost bound is unavailable or not strictly below the fee');
  const tableLimit = quantity(starter.tableLimitAtomic), dailyLimit = quantity(starter.rolling24hPerBuyerAtomic);
  const minimumReserve = quantity(starter.minimumReserveAtomic);
  if (tableLimit < MEASUREMENT_STAKE || dailyLimit < tableLimit || minimumReserve !== tableLimit * 20n) {
    locked('Published table, rolling cap or reserve floor is inconsistent');
  }
  return { marketBound, tableLimit, dailyLimit, minimumReserve };
}

async function mainnet(client) {
  if (await client.getChainId() !== CHAIN_ID) locked('Flywheel requires Base mainnet RPC');
}

export async function requireBootstrap(client, policy) {
  await mainnet(client);
  const [tx, receipt, finalized] = await Promise.all([
    client.getTransaction({ hash: policy.bootstrapTx }),
    client.getTransactionReceipt({ hash: policy.bootstrapTx }),
    client.getBlock({ blockTag: 'finalized' }),
  ]);
  if (!eqHex(tx.hash, policy.bootstrapTx) || !eqHex(receipt.transactionHash, policy.bootstrapTx) ||
      !eqHex(tx.from, policy.controller) || !eqHex(tx.to, policy.treasury) ||
      tx.value !== SEED_WEI || tx.input !== '0x' || receipt.status !== 'success' ||
      typeof receipt.blockNumber !== 'bigint' || typeof finalized.number !== 'bigint' || receipt.blockNumber > finalized.number ||
      tx.blockNumber !== receipt.blockNumber || !eqHex(tx.blockHash, receipt.blockHash)) locked('No finalized one-time 0.002 ETH bootstrap transfer from Rey');
  const canonical = await client.getBlock({ blockNumber: receipt.blockNumber });
  if (canonical.number !== receipt.blockNumber || !eqHex(canonical.hash, receipt.blockHash) ||
      (receipt.blockNumber === finalized.number && !eqHex(canonical.hash, finalized.hash)) ||
      canonical.timestamp < BigInt(policy.validFrom) || canonical.timestamp >= BigInt(policy.validUntil)) {
    locked('Bootstrap evidence is not canonical or not within the signed approval');
  }
  return { chainId: CHAIN_ID, txHash: policy.bootstrapTx, amountWei: SEED_WEI.toString(), ledgerKind: 'seed_loan_not_revenue' };
}

export async function requireOperationalGate({ client, authorization, manifest }) {
  // Fail before chain inspection or wallet access if public admission is closed.
  if (manifest?.verifiedJobs?.admission !== 'open') locked('Live mainnet admission is closed');
  const { policy, signature } = normalizePolicy(authorization);
  const message = policyMessage(policy);
  const policyDigest = keccak256(stringToHex(message));
  const limits = requireOpenManifest(manifest, policy, policyDigest);
  await mainnet(client);
  const block = await client.getBlock({ blockTag: 'latest' });
  if (block.timestamp < BigInt(policy.validFrom) || block.timestamp >= BigInt(policy.validUntil)) locked('Flywheel approval is not current');
  const read = (functionName, args) => client.readContract({
    address: policy.escrow, abi: ESCROW_ABI, functionName, args, blockNumber: block.number,
  });
  const [code, controller, treasury, asset, reserve, table, daily, stake, bps, fee, outstanding, paused, cost, expiry, costProof, ...holds] = await Promise.all([
    client.getCode({ address: policy.escrow, blockNumber: block.number }), read('controller'), read('treasury'), read('asset'), read('reserve'),
    read('tableLimit'), read('dailyWalletLimit'), read('MINIMUM_STAKE'), read('FEE_BPS'), read('fee', [MEASUREMENT_STAKE]),
    read('outstanding'), read('paused'), read('costBound'), read('costExpires'), read('costEvidence'),
    ...[0, 1, 2, 3].map(n => read('laneHeld', [n])),
  ]);
  hash(costProof);
  const sha = typeof code === 'string' && /^0x(?:[a-f0-9]{2})+$/i.test(code) ?
    '0x' + createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex') : null;
  if (!eqHex(sha, policy.runtimeSha256) || !eqHex(controller, policy.controller) ||
      !eqHex(treasury, policy.treasury) || !eqHex(asset, BASE_USDC) ||
      [policy.treasury, policy.escrow].includes(address(reserve)) ||
      paused !== false || holds.some(v => v !== false) ||
      stake !== MEASUREMENT_STAKE || bps !== 250n || fee !== MEASUREMENT_FEE ||
      table !== limits.tableLimit || daily !== limits.dailyLimit || cost !== limits.marketBound || expiry <= block.timestamp) locked('Deployed wallet controls do not match the verified release and approval');
  const reserveUsdc = await client.readContract({ address: BASE_USDC, abi: USDC_ABI,
    functionName: 'balanceOf', args: [reserve], blockNumber: block.number });
  if (reserveUsdc < limits.minimumReserve || reserveUsdc < outstanding) locked('Separate escrow reserve underfunded');
  if (!await verifyMessage({ address: policy.controller, message, signature })) locked('Invalid Rey/controller approval signature');
  const bootstrap = await requireBootstrap(client, policy);
  return { policy, policyDigest, bootstrap, blockNumber: block.number, now: second(Number(block.timestamp)), reserve: address(reserve) };
}

export async function fetchLiveManifest() {
  const response = await fetch(LIVE_MANIFEST, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) locked('Live mainnet release manifest unavailable');
  return response.json();
}
