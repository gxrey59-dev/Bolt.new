import assert from 'node:assert/strict';
import test from 'node:test';
import { planBaseUsdcSweep } from '../src/lib/revenueSweepPlan.ts';

const source = `0x${'11'.repeat(20)}`;
const destination = `0x${'22'.repeat(20)}`;

test('builds an exact, unsubmitted Base USDC review plan', () => {
  const plan = planBaseUsdcSweep({ sourceWallet: source, destination, amount: '12.340001' });
  assert.equal(plan.network, 'Base mainnet');
  assert.equal(plan.amount, '12.340001');
  assert.equal(plan.status, 'UNSUBMITTED / REVIEW ONLY');
  assert.deepEqual(plan.safety, { broadcast: false, signing: false, rpcWrites: false, privateKeysRead: false });
});

test('rejects malformed or non-positive amounts without floating-point coercion', () => {
  for (const amount of ['', '0', '0.000000', '1.0000001', '1e3', '-1']) {
    assert.throws(() => planBaseUsdcSweep({ sourceWallet: source, destination, amount }), /positive USDC/);
  }
});

test('rejects same-wallet and malformed EVM destinations', () => {
  assert.throws(() => planBaseUsdcSweep({ sourceWallet: source, destination: source, amount: '1' }), /different/);
  assert.throws(() => planBaseUsdcSweep({ sourceWallet: source, destination: '0x1234', amount: '1' }), /Destination/);
});
