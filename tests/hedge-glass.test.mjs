import assert from 'node:assert/strict';
import test from 'node:test';
import { glassPowers, glassScope } from '../src/features/hedgePowers/glass.ts';
import { verifyHedgeMarket } from '../src/features/hedgePowers/market.ts';
import { evaluateHedgePower } from '../src/features/hedgePowers/runtime.ts';

const hour = 3_600_000;
const now = Date.UTC(2026, 11, 4, 11);
const scenario = { reductionPct: 25, shockPct: -10, costBps: 100 };

function verified(changes) {
  let btc = 100, eth = 50;
  const rows = (values) => values.map((value, i) => {
    const start = now - (169 - i) * hour;
    const open = values[Math.max(i - 1, 0)];
    return [start, String(open), String(Math.max(value, open)), String(Math.min(value, open)),
      String(value), '100', start + hour - 1, '1', 1];
  });
  const closes = Array.from({ length: 169 }, (_, i) => {
    [btc, eth] = changes[i] ?? [btc, eth];
    return { btc, eth };
  });
  const market = verifyHedgeMarket(rows(closes.map(x => x.btc)), rows(closes.map(x => x.eth)), now);
  assert.equal(market.state, 'verified');
  return market;
}

const mixed = verified({ 1: [200, 100], 2: [100, 50], 165: [200, 25], 166: [100, 50], 167: [50, 25], 168: [50, 50] });
const flat = verified({});
const get = suffix => glassPowers.find(power => power.id === 'glass-' + suffix);
const run = (suffix, snapshot = mixed, input = scenario) => evaluateHedgePower(get(suffix), input, snapshot, now);

test('all twelve Mr. Glass readings run from the dated two-asset feed and retain their source and arena role', () => {
  assert.equal(glassPowers.length, 12);
  assert.equal(new Set(glassPowers.map(x => x.id)).size, glassPowers.length);
  assert.equal(new Set(glassPowers.map(x => x.hedgeTerm)).size, glassPowers.length);
  assert.match(glassScope, /osteogenesis imperfecta/);
  for (const power of glassPowers) {
    const value = evaluateHedgePower(power, scenario, mixed, now);
    assert.ok(Number.isSafeInteger(value.signal), power.id);
    assert.equal(value.state, 'verified', power.id);
    assert.equal(value.id, power.arena);
    assert.equal(value.observedAt, mixed.observedAt);
    assert.deepEqual(value.sources, mixed.sources);
    assert.equal(new URL(power.source).protocol, 'https:');
  }
});

test('counterexamples, flat hours, held-out scores and the most recent joint decline are explicit', () => {
  const result = run('counterpart');
  assert.equal(result.summary, '40.00%');
  assert.match(result.details[0], /2 opposite-direction/);
  assert.match(result.details[0], /3 same-direction/);
  assert.match(result.details[0], /163 hours/);
  assert.equal(run('gallery').summary, '2 joint declines');
  assert.equal(run('hypothesis').summary, '33.33%');
  assert.match(run('hypothesis').details[0], /first 144 hours/);
  assert.equal(run('question').summary, '1 hour');
  assert.equal(run('question', flat).summary, 'At least 168 hours');
  assert.equal(run('recall', flat).summary, '50.00%');
  for (const id of ['counterpart', 'hypothesis', 'panels']) {
    assert.equal(run(id, flat).state, 'unavailable', id);
    assert.equal(run(id, flat).signal, null, id);
  }
  const tiedTraining = verified({ 1: [200, 100], 2: [100, 200], 168: [50, 100] });
  assert.match(run('hypothesis', tiedTraining).details[0], /no majority/);
  const flatHoldout = verified({ 1: [200, 100] });
  assert.match(run('hypothesis', flatHoldout).details[0], /held-out hours contain no pair/);
});

test('shock budgets and fallback plans include the cash sleeve and one-time cost', () => {
  assert.equal(run('plans').summary, '12.25 USD');
  assert.equal(run('risk-budget').summary, '-32.75 USD');
  assert.equal(run('contingency').summary, '-4.00 USD');
  const shock = { ...scenario, shockPct: -100 };
  assert.equal(run('risk-budget', mixed, shock).summary, '-70.25 USD');
  const cash = { ...scenario, reductionPct: 100 };
  assert.equal(run('contingency', mixed, cash).summary, '-1.00 USD');
  assert.equal(run('risk-budget', mixed, cash).summary, '4.00 USD');
});

test('receipts permit rebuilding the relative move and expire before the board can use them', () => {
  const handoff = run('handoff');
  assert.equal(handoff.summary, '-100.000 pp');
  assert.match(handoff.details[0], /BTC 50 → 50, ETH 25 → 50/);
  assert.match(handoff.details[0], /2026-12-04T11:00:00.000Z/);
  assert.equal(run('attribution').summary, '50.00 USD');
  assert.equal(run('reconstruction').summary, '0.000000 bps');
  for (const power of glassPowers) {
    const stale = evaluateHedgePower(power, scenario, mixed, now + 3 * hour);
    assert.equal(stale.state, 'stale');
    assert.equal(stale.signal, null);
  }
});
