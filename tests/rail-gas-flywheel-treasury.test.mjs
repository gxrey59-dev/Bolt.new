import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASE_MAINNET_CHAIN_ID, BASE_USDC, MIN_SWAP_ATOMIC, createTreasury, creditFinalizedFee,
  availableGasReserveAtomic, lockSwapReserve, priceFinalizedSwapGas, reconcileFinalizedSwap,
} from '../wallet-policy/gas-flywheel/treasury.mjs';

const id = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const moment = 1_800_000_000;
const quote = {
  chainId: BASE_MAINNET_CHAIN_ID, asset: BASE_USDC, ethUsdcPriceAtomic: '2000000000',
  observedAt: moment - 15, expiresAt: moment + 60, source: 'unit-test:fixture-price',
};
function fee(overrides = {}) {
  return {
    chainId: BASE_MAINNET_CHAIN_ID, asset: BASE_USDC, environment: 'MAINNET', classification: 'external_verified_job',
    kind: 'treasury_fee', finality: 'finalized', verified: true, jobId: id(1), settlementTx: id(21),
    treasuryFeeAtomic: '2000000', actualGasWei: '750000000000000', settledAt: moment, ...overrides,
  };
}
const intent = { chainId: BASE_MAINNET_CHAIN_ID, intentId: id(41), amountAtomic: MIN_SWAP_ATOMIC };
function swap(overrides = {}) {
  return {
    chainId: BASE_MAINNET_CHAIN_ID, asset: BASE_USDC, finality: 'finalized', verified: true, intentId: intent.intentId,
    txHash: id(61), status: 'success', usdcSpentAtomic: '950000', actualGasWei: '1000000000000', settledAt: moment, ...overrides,
  };
}
const funded = () => creditFinalizedFee(createTreasury(), fee(), quote);
const held = () => lockSwapReserve(funded(), intent);

test('credits a finalized external fee only, rounds gas up, and preserves exact large atomic units', () => {
  const state = createTreasury();
  const sample = fee({ treasuryFeeAtomic: '9007199254740995', actualGasWei: '1', stakeAtomic: '99999999999999999999' });
  const next = creditFinalizedFee(state, sample, quote);
  assert.equal(next.gasReserveAtomic, '1');
  assert.equal(next.distributableAtomic, '9007199254740994');
  assert.equal(next.externalFeesCollectedAtomic, '9007199254740995');
  assert.equal(next.fees[0].gasCostUsdcAtomic, '1');
  assert.ok(!Object.hasOwn(next.fees[0], 'stakeAtomic'));
  assert.equal(state.gasReserveAtomic, '0');
  assert.deepEqual(creditFinalizedFee(JSON.parse(JSON.stringify(state)), sample, quote), next);
});

test('rejects sandbox, other chains or assets, internal proof, legacy receipts, refunds and unverified data', () => {
  for (const invalid of [
    { environment: 'SANDBOX' }, { chainId: 84532 }, { asset: `0x${'0'.repeat(40)}` }, { classification: 'internal_proof' },
    { kind: 'legacy_metric' }, { kind: 'refund' }, { kind: 'stake' }, { verified: false },
    { finality: 'included' }, { treasuryFeeAtomic: '-5000' }, { treasuryFeeAtomic: '0' }, { actualGasWei: 1 },
  ]) assert.throws(() => creditFinalizedFee(createTreasury(), fee(invalid), quote));
});

test('requires a source and a timestamped positive ETH/USDC quote covering settlement', () => {
  for (const invalid of [
    { source: '' }, { expiresAt: moment }, { observedAt: moment + 1 }, { expiresAt: undefined },
    { ethUsdcPriceAtomic: '0' }, { ethUsdcPriceAtomic: '1.1' }, { chainId: 84532 },
  ]) assert.throws(() => creditFinalizedFee(createTreasury(), fee(), { ...quote, ...invalid }));
});

test('rejects duplicate job ID or settlement transaction even after restart', () => {
  const state = JSON.parse(JSON.stringify(funded()));
  assert.throws(() => creditFinalizedFee(state, fee({ settlementTx: id(22) }), quote), /Job fee already credited/);
  assert.throws(() => creditFinalizedFee(state, fee({ jobId: id(2) }), quote), /Settlement transaction already recorded/);
  assert.throws(() => creditFinalizedFee({ ...state, gasReserveAtomic: '3000000' }, fee({ jobId: id(2) }), quote), /Treasury balances disagree/);
});

test('uncovered gas remains a shortfall and eligible later fees reimburse it once before distributions', () => {
  const initial = creditFinalizedFee(createTreasury(), fee({ treasuryFeeAtomic: '5000', actualGasWei: '4000000000000' }), quote);
  assert.equal(initial.gasReserveAtomic, '5000');
  assert.equal(initial.distributableAtomic, '0');
  assert.equal(initial.outstandingGasShortfallAtomic, '3000');
  const next = creditFinalizedFee(initial, fee({ jobId: id(2), settlementTx: id(22), treasuryFeeAtomic: '20000', actualGasWei: '2000000000000' }), quote);
  assert.equal(next.gasReserveAtomic, '12000');
  assert.equal(next.distributableAtomic, '13000');
  assert.equal(next.outstandingGasShortfallAtomic, '0');
  assert.equal(next.fees[1].carriedGasCoveredAtomic, '3000');
  assert.equal(next.fees[0].gasShortfallAtomic, '3000');
  const final = creditFinalizedFee(next, fee({ jobId: id(3), settlementTx: id(23), treasuryFeeAtomic: '5000', actualGasWei: '2000000000000' }), quote);
  assert.equal(final.fees[2].carriedGasCoveredAtomic, '0');
  assert.equal(final.distributableAtomic, '14000');
});

test('enforces an exact 1-USDC floor and one pending reserve lock without moving balances', () => {
  const exact = creditFinalizedFee(createTreasury(), fee({ treasuryFeeAtomic: '1000000', actualGasWei: '500000000000000' }), quote);
  assert.throws(() => lockSwapReserve(exact, { ...intent, amountAtomic: '999999' }), /below 1 USDC/);
  assert.throws(() => lockSwapReserve(exact, { ...intent, amountAtomic: '1000001' }), /exceeds the gas reserve/);
  assert.throws(() => lockSwapReserve(exact, { ...intent, chainId: 84532 }), /Base mainnet/);
  const pending = lockSwapReserve(exact, intent);
  assert.equal(pending.gasReserveAtomic, '1000000');
  assert.equal(availableGasReserveAtomic(pending), '0');
  assert.equal(availableGasReserveAtomic(exact), '1000000');
  assert.throws(() => lockSwapReserve(pending, { ...intent, intentId: id(42) }), /already pending/);
});

test('debits actual spend only after a matching independently verified final success and records native swap gas', () => {
  const state = held();
  for (const invalid of [
    { finality: 'signed' }, { finality: 'broadcast' }, { verified: false }, { chainId: 84532 },
    { intentId: id(42) }, { usdcSpentAtomic: '1000001' }, { usdcSpentAtomic: '0' }, { status: 'pending' },
    { txHash: id(21) },
  ]) assert.throws(() => reconcileFinalizedSwap(state, swap(invalid)));
  const done = reconcileFinalizedSwap(state, swap(), quote);
  assert.equal(done.gasReserveAtomic, '550000');
  assert.equal(done.distributableAtomic, '500000');
  assert.equal(done.swapGasWei, '1000000000000');
  assert.equal(done.unpricedSwapGasWei, '0');
  assert.equal(done.outstandingGasShortfallAtomic, '2000');
  assert.equal(done.pendingSwap, null);
  assert.equal(state.gasReserveAtomic, '1500000');
  assert.throws(() => reconcileFinalizedSwap(done, swap()), /transaction already recorded/);
  assert.throws(() => reconcileFinalizedSwap(done, swap({ txHash: id(62) })), /intent already reconciled/);
  assert.throws(() => lockSwapReserve(done, intent), /intent already reconciled/);
  assert.throws(() => priceFinalizedSwapGas(done, swap().txHash, quote), /already priced/);
});

test('a finalized revert releases the lock without USDC spend, retaining exact gas and optional later pricing', () => {
  const state = held();
  assert.throws(() => reconcileFinalizedSwap(state, swap({ status: 'reverted' })), /cannot debit USDC/);
  const reverted = reconcileFinalizedSwap(state, swap({ status: 'reverted', usdcSpentAtomic: '0' }));
  assert.equal(reverted.pendingSwap, null);
  assert.equal(reverted.gasReserveAtomic, state.gasReserveAtomic);
  assert.equal(reverted.swapGasWei, '1000000000000');
  assert.equal(reverted.unpricedSwapGasWei, '1000000000000');
  assert.equal(reverted.swaps[0].gasCostUsdcAtomic, null);
  assert.throws(() => reconcileFinalizedSwap(reverted, swap({ status: 'reverted', usdcSpentAtomic: '0' })), /transaction already recorded/);
  assert.throws(() => lockSwapReserve(reverted, intent), /intent already reconciled/);
  assert.equal(lockSwapReserve(reverted, { ...intent, intentId: id(42) }).pendingSwap.intentId, id(42));
  const priced = priceFinalizedSwapGas(reverted, id(61), quote);
  assert.equal(priced.unpricedSwapGasWei, '0');
  assert.equal(priced.outstandingGasShortfallAtomic, '2000');
  const paid = creditFinalizedFee(priced, fee({ jobId: id(2), settlementTx: id(22), treasuryFeeAtomic: '3000', actualGasWei: '0' }), quote);
  assert.equal(paid.fees[1].carriedGasCoveredAtomic, '2000');
  assert.equal(paid.outstandingGasShortfallAtomic, '0');
  assert.equal(paid.distributableAtomic, '501000');
});
