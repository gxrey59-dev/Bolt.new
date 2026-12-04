import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDaemonMandate, type DaemonFrame } from '../supabase/functions/_shared/daemonMandate.ts';
import { replayFrame, replayTime } from '../src/features/daemon/fixtures.ts';

const now = Date.parse(replayTime);
const evaluate = (f: unknown) => evaluateDaemonMandate(f, now);
const frame = () => replayFrame('allow');
function veto(f: unknown, reason: string) {
  const r = evaluate(f);
  assert.equal(r.action, 'VETO', JSON.stringify(r.reasons));
  assert.ok(r.reasons.includes(reason), r.reasons.join(','));
  return r;
}

test('gate calculates net expected excess, 97.5% ES, costs and peak drawdown from matched scenarios', () => {
  const r = evaluate(frame());
  assert.deepEqual(r.reasons, []);
  assert.equal(r.action, 'ALLOW');
  const [{ baseline, projected }] = r.comparisons;
  assert.equal(baseline.expectedShortfallBps, 100);
  assert.equal(projected.expectedShortfallBps, 90);
  assert.equal(projected.expectedExcessBps, (78 * 18 - 2 * 89) / 80 - 1 - frame().riskFreeBps);
  assert.equal(projected.drawdownBps.market_gap, 71);
  assert.equal(projected.liquiditySurplusCents[0], 27000);
  assert.equal(r.baselineBreach, false);
});

test('vetoes uncertain ratios, nonpositive excess and an insufficient margin of improvement', () => {
  const f = frame();
  f.states[1].returnsBps = Array(80).fill(10);
  veto(f, 'undefined_reward_to_tail_risk');
  f.states[1].returnsBps = f.states[0].returnsBps.map(x => x + 1);
  veto(f, 'reward_to_tail_risk_hurdle');
  f.states[1].returnsBps = [...Array(78).fill(-2), -50, -50];
  veto(f, 'reward_to_tail_risk_hurdle');
});

test('intermediate drawdowns, liquidity buckets, false hedges, and invalid mark quality block proposals', () => {
  const f = frame();
  f.states[1].stressPaths.market_gap = [10000, 11000, 10000];
  veto(f, 'modeled_drawdown_worsens');
  f.states[1] = frame().states[1];
  f.states[1].liquidity.forEach(b => { b.redemptionsDueCents += 29000; });
  veto(f, 'insufficient_liquidity');
  for (const [field, reason] of [
    ['liquidMarks', 'illiquid_or_unverified_marks'], ['lookThrough', 'missing_lookthrough_exposure'], ['covered', 'uncovered_or_undefined_risk'],
  ] as const) {
    const h = frame(); h.states[1][field] = false;
    assert.equal(veto(h, reason).baselineBreach, false);
  }
});

test('adverse pending and proposed leg orderings are considered independently', () => {
  const f = frame();
  f.pending.push({ instrument: 'UST-BILL-13W', side: 'buy', quantity: 1 });
  const base = f.states[0], after = f.states[1];
  f.states = [base, { ...base, mask: 1 }, { ...after, mask: 2 }, { ...after, mask: 3 }];
  const r = evaluate(f);
  assert.equal(r.action, 'ALLOW');
  assert.equal(r.comparisons.length, 2);
  f.states[2].grossCents = f.navCents + 1;
  veto(f, 'gross_leverage_limit');
  f.states[2].mask = 3;
  veto(f, 'incomplete_fill_masks');
});

test('short volatility needs independently sufficient collateral and a defined maximum loss', () => {
  const f = frame();
  f.strategy = 'capped_short_vol'; f.proposal[0].instrument = 'SPX-LISTED-PUT';
  Object.assign(f.states[1], { marginCents: 100, lossCapCents: 3500, collateralCents: 3499, covered: true });
  veto(f, 'insufficient_collateral');
  f.states[1].collateralCents = 3500;
  assert.equal(evaluate(f).action, 'ALLOW');
  f.states[1].lossCapCents = 0;
  veto(f, 'missing_option_loss_bound');
});

test('reduce-only bypasses the reward hurdle but cannot raise ES, net leverage, stress loss, or mismatch', () => {
  const f = frame(); f.mode = 'reduce_only';
  f.states[1].returnsBps = Array(80).fill(-25);
  assert.equal(evaluate(f).action, 'UNWIND_ONLY');
  f.states[1].grossCents = f.states[0].grossCents;
  veto(f, 'override_increases_risk');
  veto(f, 'override_requires_strict_exposure_reduction');
  f.states[1].grossCents = 20000;
  f.states[1].returnsBps = Array(80).fill(-120);
  veto(f, 'override_increases_risk');
});

test('only the fresh, reconciled operator-attested zero-fill portfolio can report a baseline hard breach', () => {
  const f = frame(); f.origin = 'OPERATOR_ATTESTED';
  f.states[1].grossCents = f.navCents + 1;
  assert.equal(veto(f, 'gross_leverage_limit').baselineBreach, false);
  f.states[0].grossCents = f.navCents + 1;
  const r = veto(f, 'current_portfolio_outside_hard_limits');
  assert.equal(r.baselineBreach, true);
  assert.deepEqual(r.baselineBreaches, ['gross_leverage_limit']);
  f.mode = 'reduce_only'; f.states[1].grossCents = 50000;
  assert.equal(evaluate(f).action, 'UNWIND_ONLY');
  assert.equal(evaluate(f).baselineBreach, true);
  f.origin = 'FIXTURE'; assert.equal(evaluate(f).baselineBreach, false);
  f.origin = 'OPERATOR_ATTESTED'; f.reconciled = false;
  assert.equal(veto(f, 'portfolio_unreconciled').baselineBreach, false);
  f.reconciled = true;
  assert.equal(evaluateDaemonMandate(f, now + 31000).baselineBreach, false);
});

test('invalid input, sample aliases, mismatched paths, absurd bounds and missing evidence fail closed', () => {
  for (const h of [null, ['x'], {a: true}, { ...frame(), asOf: '2026-02-30T00:00:00Z' },
    { ...frame(), scenarioIds: Array(80).fill('same') }, { ...frame(), strategy: 'naked_vol' },
    { ...frame(), requestId: 'a\\bad' }]) veto(h, 'invalid_or_incomplete_frame');
  const f = frame(); f.proposal[0].instrument = 'ANY'; veto(f, 'instrument_outside_strategy_whitelist');
  const h: DaemonFrame = frame(); h.states[1].stressPaths.market_gap.push(10001); veto(h, 'unmatched_stress_grid');
  const bad = frame(); bad.states[1].lossCapCents = 1; veto(bad, 'declared_loss_cap_below_modeled_loss');
  const ladder = frame(); ladder.states[1].liquidity[1].marginDueCents = 0; veto(ladder, 'inconsistent_liquidity_ladder');
  const sparse = frame(); sparse.states[1].returnsBps = Array(80); veto(sparse, 'invalid_or_incomplete_frame');
  assert.equal(evaluateDaemonMandate(frame(), NaN).action, 'VETO');
});
