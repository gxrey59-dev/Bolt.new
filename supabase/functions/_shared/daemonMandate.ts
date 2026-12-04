/** Reference policy for evaluating one-day PM scenarios. A favorable result is advisory. */
export const DAEMON_POLICY_VERSION = 'daemon.mandate.v1';
export const DAEMON_MAX_AGE_MS = 30_000;
export const DAEMON_INSTRUMENTS = {
  t_bills: ['UST-BILL-13W', 'UST-BILL-26W'],
  basis: ['UST-10Y-CASH', 'CME-ZN'],
  liquidity_provision: ['BTC-USD', 'ETH-USD'],
  defined_risk_convexity: ['SPX-LISTED-CALL', 'SPX-LISTED-PUT'],
  capped_short_vol: ['SPX-LISTED-CALL', 'SPX-LISTED-PUT'],
} as const;
export const DAEMON_SCENARIOS = 80;
export const DAEMON_LIQUIDITY_DAYS = [1, 7, 30] as const;
export const DAEMON_STRESS_PATHS = ['market_gap', 'funding_squeeze'] as const;
type Stress = typeof DAEMON_STRESS_PATHS[number];
export type DaemonOrigin = 'FIXTURE' | 'OPERATOR_ATTESTED';
export type DaemonStrategy = keyof typeof DAEMON_INSTRUMENTS;
export type DaemonLeg = { instrument: string; side: 'buy' | 'sell'; quantity: number };
export type DaemonBucket = { cashCents: number; proceedsCents: number; marginDueCents: number; redemptionsDueCents: number };
export type DaemonState = {
  mask: number;
  grossCents: number;
  marginCents: number;
  collateralCents: number;
  lossCapCents: number;
  lookThrough: boolean;
  liquidMarks: boolean;
  covered: boolean;
  costBps: number;
  returnsBps: number[];
  stressPaths: Record<Stress, number[]>;
  liquidity: DaemonBucket[];
};
export type DaemonFrame = {
  requestId: string; origin: DaemonOrigin; observedAt: string; asOf: string; reconciled: boolean;
  strategy: DaemonStrategy; mode: 'standard' | 'reduce_only'; navCents: number; riskFreeBps: number;
  scenarioIds: string[]; pending: DaemonLeg[]; proposal: DaemonLeg[]; states: DaemonState[];
};
export type DaemonMetrics = {
  costBps: number; expectedExcessBps: number; expectedShortfallBps: number; rewardToRisk: number | null;
  drawdownBps: Record<Stress, number>; liquiditySurplusCents: number[];
  grossCents: number; grossLeverage: number; lossCapCents: number; collateralHeadroomCents: number;
};
export type DaemonComparison = {
  pendingMask: number; proposalMask: number; baseline: DaemonMetrics; projected: DaemonMetrics;
};
export type DaemonDecision = {
  action: 'ALLOW' | 'UNWIND_ONLY' | 'VETO'; reasons: string[]; policyVersion: string;
  origin: DaemonOrigin | 'UNKNOWN'; baselineBreach: boolean; baselineBreaches: string[]; comparisons: DaemonComparison[];
};

const maxCents = 1_000_000_000_000;
const cappedEsBps = 500;
const estimationBufferBps = 1;
const bp = 10_000;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const bounded = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
const densely = <T>(xs: T[], predicate: (x: T) => boolean) => Array.from(xs).every(predicate);
const cents = (v: unknown): v is number => bounded(v, 0, maxCents);
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9.:_-]{0,79}$/i.test(v);
const fields = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(o, k));
const isoUtc = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return NaN;
  const canonical = value.includes('.') ? value : value.slice(0, -1) + '.000Z';
  return new Date(t).toISOString() === canonical ? t : NaN;
};

function leg(value: unknown): value is DaemonLeg {
  return record(value) && fields(value, ['instrument', 'side', 'quantity']) && identifier(value.instrument) &&
    (value.side === 'buy' || value.side === 'sell') && bounded(value.quantity, 1, 1_000_000_000);
}
function bucket(value: unknown): value is DaemonBucket {
  const keys = ['cashCents', 'proceedsCents', 'marginDueCents', 'redemptionsDueCents'];
  return record(value) && fields(value, keys) && keys.every(k => cents(value[k]));
}
function state(value: unknown): value is DaemonState {
  const amounts = ['grossCents', 'marginCents', 'collateralCents', 'lossCapCents'];
  const flags = ['lookThrough', 'liquidMarks', 'covered'];
  if (!record(value) || !fields(value, ['mask', ...amounts, ...flags, 'costBps', 'returnsBps', 'stressPaths', 'liquidity'])) return false;
  if (!bounded(value.mask, 0, 7) || !amounts.every(k => cents(value[k])) || !flags.every(k => typeof value[k] === 'boolean')
    || !bounded(value.costBps, 0, 1000) || !Array.isArray(value.returnsBps) || value.returnsBps.length !== DAEMON_SCENARIOS ||
    !densely(value.returnsBps, v => bounded(v, -bp, bp)) || !Array.isArray(value.liquidity) ||
    value.liquidity.length !== DAEMON_LIQUIDITY_DAYS.length || !densely(value.liquidity, bucket)) return false;
  const paths = value.stressPaths;
  if (!record(paths) || !fields(paths, [...DAEMON_STRESS_PATHS])) return false;
  return DAEMON_STRESS_PATHS.every(key => {
    const levels = paths[key];
    return Array.isArray(levels) && levels.length >= 3 && levels.length <= 64 && levels[0] === bp &&
      densely(levels, n => bounded(n, 0, 10 * bp));
  });
}

function parsed(input: unknown): input is DaemonFrame {
  if (!record(input) || !fields(input, ['requestId', 'origin', 'observedAt', 'asOf', 'reconciled', 'strategy', 'mode',
    'navCents', 'riskFreeBps', 'scenarioIds', 'pending', 'proposal', 'states'])) return false;
  return identifier(input.requestId) && (input.origin === 'FIXTURE' || input.origin === 'OPERATOR_ATTESTED')
    && Number.isFinite(isoUtc(input.observedAt)) && Number.isFinite(isoUtc(input.asOf)) && typeof input.reconciled === 'boolean'
    && typeof input.strategy === 'string' && Object.prototype.hasOwnProperty.call(DAEMON_INSTRUMENTS, input.strategy)
    && (input.mode === 'standard' || input.mode === 'reduce_only') && bounded(input.navCents, 1, maxCents)
    && bounded(input.riskFreeBps, -75, 75) && Array.isArray(input.scenarioIds) && input.scenarioIds.length === DAEMON_SCENARIOS
    && densely(input.scenarioIds, identifier) && new Set(input.scenarioIds).size === DAEMON_SCENARIOS
    && Array.isArray(input.pending) && Array.isArray(input.proposal) && input.proposal.length >= 1
    && input.pending.length + input.proposal.length <= 3 && densely(input.pending, leg) && densely(input.proposal, leg)
    && Array.isArray(input.states) && input.states.length === 2 ** (input.pending.length + input.proposal.length)
    && densely(input.states, state);
}


function drawdown(levels: number[], cost: number) {
  let peak = bp;
  let maxDrawdown = 0;
  for (const grossLevel of levels.slice(1)) {
    // One-off friction is charged at the start, before the first modeled transition.
    const level = Math.max(0, grossLevel - cost);
    peak = Math.max(peak, level);
    maxDrawdown = Math.max(maxDrawdown, bp * (peak - level) / peak);
  }
  return Math.max(cost, maxDrawdown);
}
function measure(s: DaemonState, nav: number, riskFree: number, strategy: DaemonStrategy): DaemonMetrics {
  const ordered = [...s.returnsBps].sort((a, b) => a - b);
  const mean = ordered.reduce((sum, r) => sum + r, 0) / DAEMON_SCENARIOS;
  const expectedShortfallBps = Math.max(0, s.costBps - (ordered[0] + ordered[1]) / 2);
  const expectedExcessBps = mean - s.costBps - riskFree;
  return { costBps: s.costBps, expectedShortfallBps, expectedExcessBps,
    rewardToRisk: expectedShortfallBps > 0 ? expectedExcessBps / expectedShortfallBps : null,
    drawdownBps: { market_gap: drawdown(s.stressPaths.market_gap, s.costBps),
      funding_squeeze: drawdown(s.stressPaths.funding_squeeze, s.costBps) },
    grossCents: s.grossCents, grossLeverage: (s.grossCents / nav) / (1 - s.costBps / bp), lossCapCents: s.lossCapCents,
    collateralHeadroomCents: s.collateralCents - (strategy === 'capped_short_vol' ? Math.max(s.marginCents, s.lossCapCents) : s.marginCents),
    liquiditySurplusCents: s.liquidity.map(b => b.cashCents + b.proceedsCents - b.marginDueCents - b.redemptionsDueCents) };
}

function validateState(s: DaemonState, nav: number, strategy: DaemonStrategy, reasons: Set<string>) {
  if ((strategy === 'capped_short_vol' || strategy === 'defined_risk_convexity') && s.grossCents > 0 && s.lossCapCents === 0) {
    reasons.add('missing_option_loss_bound');
  }
  if (s.collateralCents > nav) reasons.add('declared_collateral_exceeds_nav');
  if (!s.lookThrough) reasons.add('missing_lookthrough_exposure');
  if (!s.covered) reasons.add('uncovered_or_undefined_risk');
  if (!s.liquidMarks) reasons.add('illiquid_or_unverified_marks');
  for (let i = 0; i < s.liquidity.length; i++) {
    const b = s.liquidity[i];
    // Cash is unencumbered; proceeds are additional cumulative recoveries, net of haircuts and costs.
    if (b.cashCents + b.proceedsCents > nav || b.cashCents + s.collateralCents > nav) reasons.add('liquid_resources_exceed_nav');
    if (i > 0) {
      const prev = s.liquidity[i - 1];
      if (b.cashCents !== prev.cashCents || b.proceedsCents < prev.proceedsCents ||
        b.marginDueCents < prev.marginDueCents || b.redemptionsDueCents < prev.redemptionsDueCents) reasons.add('inconsistent_liquidity_ladder');
    }
  }
  const minReturn = Math.min(...s.returnsBps);
  const lowestIndex = Math.min(...s.stressPaths.market_gap, ...s.stressPaths.funding_squeeze);
  const observedLoss = Math.max(s.costBps - minReturn, bp - lowestIndex + s.costBps, 0);
  // Integer product comparisons prevent rounding away a breached loss cap.
  if (BigInt(observedLoss) * BigInt(nav) > BigInt(s.lossCapCents) * BigInt(bp)) reasons.add('declared_loss_cap_below_modeled_loss');
}

function hardLimits(m: DaemonMetrics, nav: number): string[] {
  const reasons = [];
  if (m.grossLeverage > 1) reasons.push('gross_leverage_limit');
  if (m.lossCapCents > nav / 20 || m.expectedShortfallBps > cappedEsBps) reasons.push('tail_risk_budget_exceeded');
  if (m.collateralHeadroomCents < 0) reasons.push('insufficient_collateral');
  if (m.liquiditySurplusCents.some(amount => amount < 0)) reasons.push('insufficient_liquidity');
  return reasons;
}

export function evaluateDaemonMandate(input: unknown, nowMs: number): DaemonDecision {
  const origin = record(input) && (input.origin === 'FIXTURE' || input.origin === 'OPERATOR_ATTESTED') ? input.origin : 'UNKNOWN';
  const decision: DaemonDecision = { action: 'VETO', origin, policyVersion: DAEMON_POLICY_VERSION, reasons: [], baselineBreach: false, baselineBreaches: [], comparisons: [] };
  if (!parsed(input)) { decision.reasons.push('invalid_or_incomplete_frame'); return decision; }
  const reasons = new Set<string>();
  const finish = () => { decision.reasons = [...reasons].sort(); return decision; };
  const observed = isoUtc(input.observedAt), asOf = isoUtc(input.asOf);
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 || observed > asOf || asOf > nowMs || nowMs - observed > DAEMON_MAX_AGE_MS) reasons.add('stale_or_future_snapshot');
  if (!input.reconciled) reasons.add('portfolio_unreconciled');
  const allowed: readonly string[] = DAEMON_INSTRUMENTS[input.strategy];
  if ([...input.pending, ...input.proposal].some(l => !allowed.includes(l.instrument))) reasons.add('instrument_outside_strategy_whitelist');
  const states = new Map(input.states.map(s => [s.mask, s]));
  if (states.size !== input.states.length || input.states.some(s => s.mask >= input.states.length)) reasons.add('incomplete_fill_masks');
  const reference = input.states[0].stressPaths;
  if (input.states.some(s => DAEMON_STRESS_PATHS.some(key => s.stressPaths[key].length !== reference[key].length))) reasons.add('unmatched_stress_grid');
  if (reasons.size) return finish();
  const current = states.get(0)!;
  // A hypothetical bad fill must not latch the gate. Assess the attested current book on its own.
  validateState(current, input.navCents, input.strategy, reasons);
  if (reasons.size) return finish();
  const baseLimits = hardLimits(measure(current, input.navCents, input.riskFreeBps, input.strategy), input.navCents);
  if (input.origin === 'OPERATOR_ATTESTED' && baseLimits.length) {
    decision.baselineBreach = true;
    decision.baselineBreaches = baseLimits;
  }
  if (input.mode === 'standard' && baseLimits.length) reasons.add('current_portfolio_outside_hard_limits');
  for (const s of input.states) if (s.mask !== 0) validateState(s, input.navCents, input.strategy, reasons);
  if (reasons.size) return finish();

  const metrics = new Map(input.states.map(s => [s.mask, measure(s, input.navCents, input.riskFreeBps, input.strategy)]));
  const pendingStates = 2 ** input.pending.length, proposalStates = 2 ** input.proposal.length;
  for (let p = 0; p < pendingStates; p++) {
    const base = metrics.get(p)!;
    for (let q = 1; q < proposalStates; q++) {
      const after = metrics.get(p + q * pendingStates)!;
      decision.comparisons.push({ pendingMask: p, proposalMask: q, baseline: base, projected: after });
      if (DAEMON_STRESS_PATHS.some(key => after.drawdownBps[key] > base.drawdownBps[key])) reasons.add('modeled_drawdown_worsens');
      if (after.liquiditySurplusCents.some((surplus, i) => surplus < Math.min(0, base.liquiditySurplusCents[i]))) reasons.add('liquidity_mismatch_worsens');
      if (input.mode === 'reduce_only') {
        if (after.grossCents > base.grossCents || after.grossLeverage > base.grossLeverage || after.lossCapCents > base.lossCapCents || after.expectedShortfallBps > base.expectedShortfallBps ||
          after.collateralHeadroomCents < Math.min(0, base.collateralHeadroomCents)) reasons.add('override_increases_risk');
        if (q === proposalStates - 1 && after.grossCents >= base.grossCents) reasons.add('override_requires_strict_exposure_reduction');
      } else {
        for (const breach of hardLimits(after, input.navCents)) reasons.add(breach);
        if (base.expectedShortfallBps <= 0 || after.expectedShortfallBps <= 0) reasons.add('undefined_reward_to_tail_risk');
        else if (after.expectedExcessBps <= estimationBufferBps ||
          (after.expectedExcessBps - estimationBufferBps) / after.expectedShortfallBps <=
          (base.expectedExcessBps + estimationBufferBps) / base.expectedShortfallBps) reasons.add('reward_to_tail_risk_hurdle');
      }
    }
  }
  if (!reasons.size) decision.action = input.mode === 'reduce_only' ? 'UNWIND_ONLY' : 'ALLOW';
  return finish();
}
