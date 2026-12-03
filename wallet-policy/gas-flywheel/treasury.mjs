// Deterministic journal arithmetic only. The caller must independently verify chain evidence.
export const BASE_MAINNET_CHAIN_ID = 8453;
export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const MIN_SWAP_ATOMIC = '1000000';
const WEI_PER_ETH = 10n ** 18n;
const UINT256_MAX = (1n << 256n) - 1n;

function check(condition, message) { if (!condition) throw new Error(message); }
function uint(value, label) {
  check(typeof value === 'string' && /^(0|[1-9]\d{0,77})$/.test(value), `${label} must be an unsigned atomic decimal string`);
  const result = BigInt(value);
  check(result <= UINT256_MAX, `${label} exceeds uint256`);
  return result;
}
function hash(value, label) {
  check(typeof value === 'string' && /^0x(?!0{64}$)[0-9a-f]{64}$/i.test(value), `${label} must be a nonzero bytes32 hash`);
  return value.toLowerCase();
}
function amount(result, label) { return uint(result.toString(), label).toString(); }
function time(value, label) {
  check(Number.isSafeInteger(value) && value >= 0, `${label} must be integer Unix seconds`);
  return value;
}
function mainnet(value) {
  check(value?.chainId === BASE_MAINNET_CHAIN_ID && typeof value.asset === 'string' && value.asset.toLowerCase() === BASE_USDC, 'Expected Base mainnet and native USDC');
}
function finalized(value) {
  mainnet(value);
  check(value.finality === 'finalized' && value.verified === true, 'Verified finalized chain evidence is required');
}
function valueGas(gasWei, quote, settledAt) {
  mainnet(quote);
  time(quote.observedAt, 'quote observedAt');
  time(quote.expiresAt, 'quote expiresAt');
  check(quote.observedAt <= settledAt && settledAt < quote.expiresAt, 'Timestamped ETH/USDC quote must cover the settlement time');
  check(typeof quote.source === 'string' && /^\S(?:[^\x00-\x1f\x7f]{0,254}\S)?$/.test(quote.source), 'Quote source must be an evidence reference');
  const price = uint(quote.ethUsdcPriceAtomic, 'ETH/USDC quote price');
  check(price > 0n, 'ETH/USDC quote price must be positive');
  const cost = (gasWei * price + WEI_PER_ETH - 1n) / WEI_PER_ETH;
  return {
    cost,
    reference: { source: quote.source, ethUsdcPriceAtomic: price.toString(), observedAt: quote.observedAt, expiresAt: quote.expiresAt },
  };
}

export function createTreasury() {
  return {
    version: 1, gasReserveAtomic: '0', distributableAtomic: '0', outstandingGasShortfallAtomic: '0',
    externalFeesCollectedAtomic: '0', swapGasWei: '0', unpricedSwapGasWei: '0', pendingSwap: null, fees: [], swaps: [],
  };
}

function totals(state) {
  check(state?.version === 1 && Array.isArray(state.fees) && Array.isArray(state.swaps), 'Invalid treasury state');
  let reserve = 0n, distributable = 0n, outstanding = 0n, collected = 0n;
  let swapGasWei = 0n, unpricedSwapGasWei = 0n;
  const jobIds = new Set(), transactions = new Set(), intentIds = new Set();
  for (const row of state.fees) {
    const job = hash(row.jobId, 'job id'), tx = hash(row.settlementTx, 'fee settlement tx');
    check(!jobIds.has(job) && !transactions.has(tx), 'Duplicate fee in treasury state');
    jobIds.add(job);
    transactions.add(tx);
    const gross = uint(row.treasuryFeeAtomic, 'gross treasury fee'), gas = uint(row.gasCostUsdcAtomic, 'job gas cost');
    const reserveCredit = uint(row.gasReserveCreditAtomic, 'reserve credit'), distroCredit = uint(row.distributableCreditAtomic, 'distributable credit');
    const currentCoverage = uint(row.currentJobGasCoveredAtomic, 'job gas coverage'), carriedCoverage = uint(row.carriedGasCoveredAtomic, 'carried gas coverage');
    const newShortfall = uint(row.gasShortfallAtomic, 'job gas shortfall');
    check(gross > 0n && gross === reserveCredit + distroCredit && reserveCredit === currentCoverage + carriedCoverage && gas === currentCoverage + newShortfall, 'Fee postings do not reconcile');
    reserve += reserveCredit;
    distributable += distroCredit;
    collected += gross;
    outstanding += newShortfall - carriedCoverage;
  }
  for (const row of state.swaps) {
    const intent = hash(row.intentId, 'swap intent id'), tx = hash(row.txHash, 'swap tx');
    check(!intentIds.has(intent) && !transactions.has(tx), 'Duplicate swap in treasury state');
    intentIds.add(intent);
    transactions.add(tx);
    const locked = uint(row.amountLockedAtomic, 'locked swap amount'), spent = uint(row.usdcSpentAtomic, 'actual swap spend');
    const gas = uint(row.actualGasWei, 'actual swap gas');
    check(locked >= BigInt(MIN_SWAP_ATOMIC) && ((row.status === 'success' && spent > 0n && spent <= locked) || (row.status === 'reverted' && spent === 0n)), 'Invalid finalized swap postings');
    reserve -= spent;
    swapGasWei += gas;
    if (row.gasCostUsdcAtomic === null) unpricedSwapGasWei += gas;
    else outstanding += uint(row.gasCostUsdcAtomic, 'priced swap gas');
  }
  const values = {
    gasReserveAtomic: reserve, distributableAtomic: distributable, outstandingGasShortfallAtomic: outstanding,
    externalFeesCollectedAtomic: collected, swapGasWei, unpricedSwapGasWei,
  };
  if (state.pendingSwap !== null) {
    const id = hash(state.pendingSwap?.intentId, 'pending intent id');
    const locked = uint(state.pendingSwap?.amountAtomic, 'pending swap lock');
    check(!intentIds.has(id) && locked >= BigInt(MIN_SWAP_ATOMIC) && locked <= reserve, 'Invalid treasury reserve lock');
  }
  return { values, jobIds, transactions, intentIds };
}

function verifyState(state) {
  const view = totals(state);
  for (const [field, value] of Object.entries(view.values)) {
    check(state[field] === amount(value, field), 'Treasury balances disagree with journal');
  }
  return view;
}

function withTotals(state) {
  return { ...state, ...Object.fromEntries(Object.entries(totals(state).values).map(([key, value]) => [key, amount(value, key)])) };
}

export function availableGasReserveAtomic(state) {
  const { values } = verifyState(state);
  return (values.gasReserveAtomic - BigInt(state.pendingSwap?.amountAtomic ?? '0')).toString();
}

export function creditFinalizedFee(state, evidence, quote) {
  const { jobIds, transactions, values } = verifyState(state);
  finalized(evidence);
  check(evidence.environment === 'MAINNET' && evidence.classification === 'external_verified_job' && evidence.kind === 'treasury_fee', 'Only verified external mainnet treasury fees may be credited');
  const jobId = hash(evidence.jobId, 'job id'), settlementTx = hash(evidence.settlementTx, 'fee settlement tx');
  check(!jobIds.has(jobId), 'Job fee already credited');
  check(!transactions.has(settlementTx), 'Settlement transaction already recorded');
  const gross = uint(evidence.treasuryFeeAtomic, 'gross treasury fee');
  const gasWei = uint(evidence.actualGasWei, 'actual job gas');
  const settledAt = time(evidence.settledAt, 'job settledAt');
  check(gross > 0n, 'Treasury fee must be positive');
  const priced = valueGas(gasWei, quote, settledAt);
  const current = gross < priced.cost ? gross : priced.cost;
  const remainder = gross - current;
  // Only the uncovered remainder of previously recorded costs can be reimbursed again.
  const carried = remainder < values.outstandingGasShortfallAtomic ? remainder : values.outstandingGasShortfallAtomic;
  const row = {
    jobId, settlementTx, settledAt, treasuryFeeAtomic: gross.toString(), actualGasWei: gasWei.toString(),
    gasCostUsdcAtomic: amount(priced.cost, 'job gas cost'), gasQuote: priced.reference,
    currentJobGasCoveredAtomic: current.toString(), carriedGasCoveredAtomic: carried.toString(),
    gasReserveCreditAtomic: (current + carried).toString(), distributableCreditAtomic: (remainder - carried).toString(),
    gasShortfallAtomic: (priced.cost - current).toString(),
  };
  return withTotals({ ...state, fees: [...state.fees, row] });
}

export function lockSwapReserve(state, intent) {
  const { intentIds, values } = verifyState(state);
  check(intent?.chainId === BASE_MAINNET_CHAIN_ID, 'Swap intent must target Base mainnet');
  check(!state.pendingSwap, 'A swap intent is already pending');
  const intentId = hash(intent.intentId, 'swap intent id');
  check(!intentIds.has(intentId), 'Swap intent already reconciled');
  const locked = uint(intent.amountAtomic, 'swap reserve amount');
  check(locked >= BigInt(MIN_SWAP_ATOMIC), 'Swap reserve lock is below 1 USDC');
  check(locked <= values.gasReserveAtomic, 'Swap reserve lock exceeds the gas reserve');
  return { ...state, pendingSwap: { intentId, amountAtomic: locked.toString() } };
}

export function reconcileFinalizedSwap(state, evidence, quote) {
  const { transactions, intentIds } = verifyState(state);
  finalized(evidence);
  const intentId = hash(evidence.intentId, 'swap intent id'), txHash = hash(evidence.txHash, 'finalized swap tx');
  check(!transactions.has(txHash), 'Swap transaction already recorded');
  check(!intentIds.has(intentId), 'Swap intent already reconciled');
  check(state.pendingSwap?.intentId === intentId, 'No matching pending swap intent');
  const locked = uint(state.pendingSwap.amountAtomic, 'pending swap lock');
  const spent = uint(evidence.usdcSpentAtomic, 'actual swap USDC spend');
  const gasWei = uint(evidence.actualGasWei, 'actual swap gas');
  const settledAt = time(evidence.settledAt, 'swap settledAt');
  check(evidence.status === 'success' || evidence.status === 'reverted', 'Expected a finalized success or revert');
  if (evidence.status === 'success') check(spent > 0n && spent <= locked, 'Successful swap debit must be positive and no larger than the lock');
  else check(spent === 0n, 'Reverted swap cannot debit USDC');
  const priced = quote !== undefined ? valueGas(gasWei, quote, settledAt) : null;
  const row = {
    intentId, txHash, status: evidence.status, settledAt, amountLockedAtomic: locked.toString(), usdcSpentAtomic: spent.toString(),
    actualGasWei: gasWei.toString(), gasCostUsdcAtomic: priced ? amount(priced.cost, 'swap gas cost') : gasWei === 0n ? '0' : null,
    gasQuote: priced?.reference ?? null,
  };
  return withTotals({ ...state, pendingSwap: null, swaps: [...state.swaps, row] });
}

export function priceFinalizedSwapGas(state, txHash, quote) {
  verifyState(state);
  const normalizedTx = hash(txHash, 'finalized swap tx');
  const index = state.swaps.findIndex((row) => row.txHash === normalizedTx);
  check(index >= 0, 'Unknown finalized swap transaction');
  const row = state.swaps[index];
  check(row.gasCostUsdcAtomic === null, 'Finalized swap gas already priced');
  const priced = valueGas(uint(row.actualGasWei, 'actual swap gas'), quote, row.settledAt);
  const swaps = state.swaps.map((swap, i) => i === index ? { ...swap, gasCostUsdcAtomic: amount(priced.cost, 'swap gas cost'), gasQuote: priced.reference } : swap);
  return withTotals({ ...state, swaps });
}
