import { MAXWELL_POLICY } from './maxwellFixtures.ts';
import { limitsForMetric } from './maxwellTypes.ts';
import type { GateDecision, GateFrame, GateMetric, GateMetrics, GateOrder, GatePolicy } from './maxwellTypes.ts';
import { checkGateFrame, checkGatePolicy, identifier, InvalidGateInput, isMap, utcFormat } from './maxwellValidation.ts';
export { MAXWELL_FRAMES, MAXWELL_POLICY } from './maxwellFixtures.ts';
export type { GateDecision, GateFrame, GateMetrics, GatePolicy } from './maxwellTypes.ts';

const caps = Object.keys(limitsForMetric) as (keyof typeof limitsForMetric)[];
const lowerBetter: GateMetric[] = [...caps, 'short_inventory_cents'];
const floors = { cash_floor_cents: 'min_cash_cents', available_collateral_cents: 'min_available_collateral_cents' } as const;
const floorMetrics = Object.keys(floors) as (keyof typeof floors)[];
const min = (a: bigint, b: bigint) => a < b ? a : b;
const max = (a: bigint, b: bigint) => a > b ? a : b;
const abs = (a: bigint) => a < 0n ? -a : a;
const bps = 10000n;

// BigInt preserves exact cents and conservative rounding, even when a valid units × mark exceeds 2^53.
function ceilDivide(numerator: bigint, denominator: bigint) {
  return numerator > 0n ? (numerator + denominator - 1n) / denominator : numerator / denominator;
}
function* fills(orders: GateOrder[]): Generator<GateOrder[]> {
  const count = 2 ** orders.length;
  for (let mask = 0; mask < count; mask++) {
    yield orders.filter((_, index) => (mask & (1 << (orders.length - index - 1))) !== 0);
  }
}
function reserveCash(frame: GateFrame, policy: GatePolicy, orders: GateOrder[]) {
  let cash = BigInt(frame.snapshot.cash_cents);
  for (const order of orders) {
    const ceiling = BigInt(frame.snapshot.market[order.symbol].buy_ceiling_cents);
    const units = BigInt(order.delta_units);
    cash -= ceilDivide(abs(units) * ceiling * BigInt(policy.instruments[order.symbol].fee_bps), bps);
    if (units > 0n) cash -= units * ceiling;
  }
  return cash;
}
function measure(frame: GateFrame, policy: GatePolicy, selected: GateOrder[], cash: bigint) {
  const positions = new Map(Object.entries(frame.snapshot.positions).map(([symbol, units]) => [symbol, BigInt(units)]));
  for (const leg of selected) positions.set(leg.symbol, (positions.get(leg.symbol) ?? 0n) + BigInt(leg.delta_units));
  const metrics: GateMetrics = {
    gross_exposure_cents: 0n, stressed_loss_cents: 0n, largest_position_cents: 0n,
    liquidity_days_x100: 0n, short_inventory_cents: 0n, collateral_required_cents: 0n,
    cash_floor_cents: cash, available_collateral_cents: cash,
  };
  const shocks = Object.values(policy.scenarios);
  const changes = shocks.map(() => 0n);
  for (const [symbol, units] of positions) {
    const instrument = policy.instruments[symbol];
    const market = frame.snapshot.market[symbol];
    const value = units * BigInt(market.mark_cents);
    const absolute = abs(value);
    metrics.gross_exposure_cents += absolute;
    metrics.largest_position_cents = max(metrics.largest_position_cents, absolute);
    metrics.short_inventory_cents += max(-value, 0n);
    metrics.collateral_required_cents += ceilDivide(absolute * BigInt(instrument.collateral_bps), bps);
    const volume = BigInt(market.adv_cents) * BigInt(instrument.participation_bps);
    metrics.liquidity_days_x100 = max(metrics.liquidity_days_x100, ceilDivide(absolute * 100n * bps, volume));
    shocks.forEach((shock, index) => { changes[index] += value * BigInt(shock[symbol]); });
  }
  const losses = changes.map(change => max(0n, ceilDivide(-change, bps)));
  metrics.stressed_loss_cents = losses.reduce(max, 0n);
  metrics.available_collateral_cents -= metrics.collateral_required_cents;
  return { metrics, losses };
}
function worst(rows: GateMetrics[]): GateMetrics {
  const result = { ...rows[0] };
  for (const row of rows.slice(1)) {
    for (const key of lowerBetter) result[key] = max(result[key], row[key]);
    for (const key of floorMetrics) result[key] = min(result[key], row[key]);
  }
  return result;
}
function breaches(m: GateMetrics, p: GatePolicy) {
  const reasons: string[] = caps.filter(k => m[k] > BigInt(p.limits[limitsForMetric[k]]));
  if (m.short_inventory_cents > 0n) reasons.push('uncovered_sell');
  for (const k of floorMetrics) if (m[k] < BigInt(p.limits[floors[k]])) reasons.push(k);
  return reasons;
}
type Reading = ReturnType<typeof measure>;
function unwindIssues(frame: GateFrame, policy: GatePolicy, rows: { baseline: Reading; projected: Reading[] }[]) {
  if (frame.proposal.legs.some(o => o.delta_units > 0)) return ['unwind_must_only_sell_existing_positions'];
  for (const { baseline, projected } of rows) {
    if (baseline.metrics.short_inventory_cents > 0n) return ['pending_orders_must_be_reconciled_before_unwind'];
    // Row zero is no proposed fills. The last row is all proposed fills.
    for (const next of projected.slice(1)) {
      if (next.metrics.short_inventory_cents > 0n) return ['unwind_can_create_short_inventory'];
      if (lowerBetter.some(k => next.metrics[k] > baseline.metrics[k])) return ['unwind_worsens_portfolio_risk'];
      if (next.losses.some((loss, i) => loss > baseline.losses[i])) return ['unwind_worsens_specific_stress_scenario'];
      if (floorMetrics.some(k => next.metrics[k] < min(baseline.metrics[k], BigInt(policy.limits[floors[k]])))) {
        return ['unwind_worsens_cash_or_collateral_below_floor'];
      }
    }
    if (projected[projected.length - 1].metrics.gross_exposure_cents >= baseline.metrics.gross_exposure_cents) {
      return ['unwind_does_not_reduce_exposure'];
    }
  }
  return [];
}
export function evaluateMaxwell(input: unknown, policy: GatePolicy = MAXWELL_POLICY, origin: GateDecision['origin'] = 'FIXTURE'): GateDecision {
  if (origin !== 'FIXTURE' && origin !== 'CLIENT_REPLAY') throw new InvalidGateInput('origin must identify fixture or client replay');
  checkGatePolicy(policy);
  const data = isMap(input) ? input : {};
  const audit: GateDecision = {
    request_id: typeof data.request_id === 'string' && identifier.test(data.request_id) ? data.request_id : 'invalid',
    as_of: typeof data.as_of === 'string' && utcFormat.test(data.as_of) ? data.as_of : null,
    policy_version: policy.version, origin, action: 'VETO', reasons: [], baseline: null, projected: null,
  };
  try { checkGateFrame(input, policy); } catch (error) {
    if (!(error instanceof InvalidGateInput)) throw error;
    audit.reasons = [error.message];
    return audit;
  }
  const reservedBefore = reserveCash(input, policy, input.pending);
  const reservedAfter = reserveCash(input, policy, [...input.pending, ...input.proposal.legs]);
  const possible = [...fills(input.proposal.legs)];
  const rows = [...fills(input.pending)].map(pending => ({
    baseline: measure(input, policy, pending, reservedBefore),
    projected: possible.map(subset => measure(input, policy, [...pending, ...subset], reservedAfter)),
  }));
  audit.baseline = worst(rows.map(row => row.baseline.metrics));
  audit.projected = worst(rows.flatMap(row => row.projected.map(r => r.metrics)));
  const reduce = input.proposal.mode === 'reduce_only';
  const reasons = reduce ? unwindIssues(input, policy, rows) : breaches(audit.projected, policy);
  if (reasons.length) audit.reasons = reasons;
  else {
    audit.action = reduce ? 'UNWIND_ONLY' : 'ALLOW';
    audit.reasons = [reduce ? 'verified_risk_reduction' : 'within_all_hard_limits'];
  }
  return audit;
}
