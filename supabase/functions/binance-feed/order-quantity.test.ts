import assert from 'node:assert/strict';
import { test } from 'node:test';
import { floorLotQuantity, sizeMarketEntry } from './order-quantity.ts';
import { parseOrderReceipt, runClaimedExit } from './trade-safety.ts';

test('keeps a SEIUSDT close of 137.2 at the exact 0.1 lot boundary', async () => {
  const step = '0.10000000';
  assert.equal(Number((Math.floor(137.2 / 0.1) * 0.1).toFixed(1)), 137.1);
  const wire = floorLotQuantity(137.2, step);
  assert.equal(wire, '137.2');
  const result = await runClaimedExit({
    quantity: 137.2, claimToken: 'fixture', claim: async () => true,
    submit: async () => parseOrderReceipt({
      orderId: '123', status: 'FILLED', executedQty: wire, cummulativeQuoteQty: '5.87',
    }, Number(wire)),
  });
  assert.equal(result.error, null);
});

test('a genuine sub-lot remainder still requires reconciliation', async () => {
  const wire = floorLotQuantity(137.29, '0.10000000');
  assert.equal(wire, '137.2');
  assert.equal(floorLotQuantity(137.199999999, '0.1'), '137.1');
  const result = await runClaimedExit({
    quantity: 137.29, claimToken: 'fixture', claim: async () => true,
    submit: async () => parseOrderReceipt({
      orderId: '123', status: 'FILLED', executedQty: wire, cummulativeQuoteQty: '5.87',
    }, Number(wire)),
  });
  assert.match(result.error ?? '', /remaining inventory must be reconciled/);
});

test('serializes exactly for scientific notation, multi-unit steps and raw balances', () => {
  assert.equal(floorLotQuantity(3e-8, '0.00000001'), '0.00000003');
  assert.equal(floorLotQuantity('1.2499', '0.25000000'), '1.00');
  assert.equal(floorLotQuantity('37', '5.00000000'), '35');
  assert.equal(floorLotQuantity('0.09999', '0.1'), '0.0');
  assert.equal(floorLotQuantity('1.299999999999999999', '0.1'), '1.2');
  assert.equal(floorLotQuantity(floorLotQuantity(137.2, '0.1')!, '0.1'), '137.2');
});

test('rejects invalid rates and negative or unavailable quantities', () => {
  for (const bad of ['', '0', '-0.1', 'NaN', '1e1000']) assert.equal(floorLotQuantity(137.2, bad), null);
  for (const bad of [-1, NaN, Infinity, 'not available']) assert.equal(floorLotQuantity(bad, '0.1'), null);
});

test('uses the pair minimum after rounding without increasing the live budget', () => {
  const rules = { trading: true, minQty: 0.1, stepSize: '0.1', minNotional: 1 };
  const budget = 27.7562733 * 0.1;
  const size = sizeMarketEntry(budget, 0.05, rules);
  assert.deepEqual(size, { quantity: 55.5 });
  assert.ok(55.5 * 0.05 <= budget);
  assert.ok('reason' in sizeMarketEntry(budget, 0.05, { ...rules, minNotional: 5 }));
  assert.ok('reason' in sizeMarketEntry(1, 0.7, { ...rules, stepSize: '1' }));
  assert.ok('reason' in sizeMarketEntry(budget, 0.05));
  assert.ok('reason' in sizeMarketEntry(budget, 0.05, { ...rules, trading: false }));
  assert.ok('reason' in sizeMarketEntry(budget, 0.05, { ...rules, minNotional: 0 }));
});
