import assert from 'node:assert/strict';
import test from 'node:test';
import { phantomPowers, phantomScope } from '../src/features/hedgePowers/phantom.ts';
import { verifyHedgeMarket } from '../src/features/hedgePowers/market.ts';
import { evaluateHedgePower } from '../src/features/hedgePowers/runtime.ts';

const now = Date.UTC(2026, 10, 30, 12);
const hour = 3_600_000;
const scenario = { reductionPct: 25, shockPct: -10, costBps: 10 };
const byId = id => phantomPowers.find(power => power.id === `phantom-${id}`);
function marketWith(btcTail, ethTail) {
  function rows(tail) {
    const prices = [...Array(169 - tail.length).fill(tail[0]), ...tail];
    return prices.map((price, i) => {
      const start = now - (169 - i) * hour;
      const open = prices[Math.max(0, i - 1)];
      const wick = tail.length > 1 ? 1 : 0;
      return [start, String(open), String(Math.max(open, price) + wick), String(Math.min(open, price) - wick), String(price), String(10 + i), start + hour - 1, '0', 3];
    });
  }
  const market = verifyHedgeMarket(rows(btcTail), rows(ethTail), now);
  assert.equal(market.state, 'verified');
  return market;
}
const sample = marketWith([100, 80, 100, 110], [50, 60, 50, 40]);
function run(id, market = sample, overrides = {}) {
  return evaluateHedgePower(byId(id), { ...scenario, ...overrides }, market, now);
}

test('all character entries run through the actual hedge runner with evidence, source and finite board readings', () => {
  assert.equal(phantomPowers.length, 54);
  assert.equal(new Set(phantomPowers.map(power => power.id)).size, 54);
  assert.equal(new Set(phantomPowers.map(power => power.hedgeTerm)).size, 54);
  assert.match(phantomScope, /unproduced/);
  assert.match(byId('software').basis, /Device-assisted/);
  assert.match(byId('weather').basis, /Temporary/);
  assert.match(byId('teleport').basis, /Unconfirmed/);
  assert.match(byId('size').basis, /Clone-only/);
  for (const power of phantomPowers) {
    const result = evaluateHedgePower(power, scenario, sample, now);
    assert.equal(result.state, 'verified', power.id);
    assert.ok(Number.isSafeInteger(result.signal) && result.signal >= 0, power.id);
    assert.deepEqual(result.sources, sample.sources);
    assert.equal(result.observedAt, sample.observedAt);
    assert.equal(new URL(power.source).host, 'dannyphantom.fandom.com');
  }
});

test('hourly joint moves, asset units, path drawdown and rebalance differences use their stated bases', () => {
  assert.equal(run('going-ghost').summary, '1.225 USD');
  assert.equal(run('going-ghost', sample, { reductionPct: 0 }).summary, '0 USD');
  assert.equal(run('partial').summary, '0.3409091 BTC');
  assert.equal(run('ray').summary, '-11 USD');
  assert.equal(run('wail').summary, '-5%');
  assert.equal(run('durability').summary, '-20%');
  assert.equal(run('heal').summary, '1');
  assert.equal(run('software').summary, '95 USD');
  assert.equal(run('reconstitute').summary, '3.9583 USD');
  assert.equal(run('duplicate').summary, '0.375 ETH');
  assert.equal(run('sustain').summary, '0.2270455 BTC');
});

test('flat series, undefined ratios, stale data and scenario costs retain explicit meanings', () => {
  const flat = marketWith([100], [50]);
  for (const id of ['absorb-power', 'elasticity', 'light', 'xray', 'sense', 'resistance', 'reflexes', 'shield']) {
    const reading = run(id, flat);
    assert.equal(reading.state, 'unavailable', id);
    assert.equal(reading.signal, null, id);
  }
  assert.equal(run('heal', flat).summary, '0');
  assert.equal(run('going-ghost', flat).summary, '-0.025 USD');
  assert.equal(run('flight', flat).summary, '0%');
  for (const power of phantomPowers) {
    const stale = evaluateHedgePower(power, scenario, sample, now + 3 * hour);
    assert.equal(stale.state, 'stale');
    assert.equal(stale.signal, null);
  }
});
