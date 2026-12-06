import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyHedgeMarket } from '../src/features/hedgePowers/market.ts';
import { evaluateHedgePower } from '../src/features/hedgePowers/runtime.ts';

const hour = 3_600_000;
const now = Date.UTC(2026, 11, 4, 10);
const rows = Array.from({ length: 169 }, (_, index) => {
  const start = now - (169 - index) * hour;
  return [start, '9', '11', '8', '10', '3', start + hour - 1, '30', 1];
});
const market = verifyHedgeMarket(rows, rows, now);
const scenario = { reductionPct: 25, shockPct: -10, costBps: 5 };
const power = {
  arena: 'shield', evaluate: ({ portfolio }) => {
    assert.equal(portfolio.totalValueUsd, 100);
    assert.deepEqual(portfolio.positions.map(row => row.valueUsd), [50, 50]);
    return { value: 'Sample check', detail: 'Uses two observed closes.', signal: 7 };
  },
};

test('hedge operations attach dated observations and cannot use wallet positions', () => {
  const reading = evaluateHedgePower(power, scenario, market, now);
  assert.equal(reading.state, 'verified');
  assert.equal(reading.signal, 7);
  assert.equal(reading.observedAt, market.observedAt);
  assert.deepEqual(reading.sources, market.sources);
});

test('bad settings, future, stale and missing evidence cannot influence a board', () => {
  const mustSkip = { arena: 'charge', evaluate: () => { throw Error('should not run'); } };
  for (const reading of [
    evaluateHedgePower(mustSkip, { ...scenario, costBps: 0.1 }, market, now),
    evaluateHedgePower(mustSkip, scenario, market, now + 2 * hour + 1),
    evaluateHedgePower(mustSkip, scenario, market, now - 1),
    evaluateHedgePower(mustSkip, scenario, verifyHedgeMarket([], [], now), now),
  ]) {
    assert.notEqual(reading.state, 'verified');
    assert.equal(reading.signal, null);
  }
});

test('undefined ratios and invalid effect values leave an observed reading unusable on the board', () => {
  for (const signal of [null, NaN, -1, 1.5, 1_000_001]) {
    const reading = evaluateHedgePower({ ...power, evaluate: () => ({ value: 'Undefined', detail: 'Test', signal }) }, scenario, market, now);
    assert.equal(reading.state, 'unavailable');
    assert.equal(reading.signal, null);
  }
});
