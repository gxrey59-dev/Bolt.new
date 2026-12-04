import { limitsForMetric } from './maxwellTypes.ts';
import type { GateFrame, GateOrder, GatePolicy } from './maxwellTypes.ts';

export class InvalidGateInput extends Error {}
export const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
export const utcFormat = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/;
const symbolFormat = /^[A-Z][A-Z0-9_.-]{0,15}$/;
const maxField = 10 ** 12;
function invalid(reason: string): never { throw new InvalidGateInput(reason); }
export function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function exact(value: unknown, names: string[], label: string): asserts value is Record<string, unknown> {
  if (!isMap(value) || Object.keys(value).length !== names.length || names.some(n => !Object.prototype.hasOwnProperty.call(value, n))) {
    invalid(label + ': missing or unexpected fields');
  }
}
function int(value: unknown, name: string, low = 0, high = maxField): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) invalid(name + ': integer out of bounds');
  return value;
}
function token(value: unknown, name: string) {
  if (typeof value !== 'string' || !identifier.test(value)) invalid(name + ': invalid identifier');
}
function utc(value: unknown, name: string): bigint {
  if (typeof value !== 'string' || !utcFormat.test(value)) invalid(name + ': expected UTC timestamp ending with Z');
  const whole = value.slice(0, 19);
  const epoch = Date.parse(whole + 'Z');
  if (whole.startsWith('0000') || !Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 19) !== whole) invalid(name + ': invalid timestamp');
  const micros = value.length > 20 ? value.slice(20, -1).padEnd(6, '0') : '0';
  return BigInt(epoch) * 1000n + BigInt(micros);
}
export function checkGatePolicy(value: unknown): asserts value is GatePolicy {
  exact(value, ['version', 'max_age_seconds', 'allowed', 'instruments', 'scenarios', 'limits'], 'policy');
  token(value.version, 'policy version');
  int(value.max_age_seconds, 'max age', 1, 3600);
  const symbols = value.allowed;
  if (!Array.isArray(symbols) || symbols.length < 1 || symbols.length > 32 || new Set(symbols).size !== symbols.length ||
      symbols.some(s => typeof s !== 'string' || !symbolFormat.test(s))) invalid('allowed: expected distinct symbols');
  exact(value.instruments, symbols, 'instrument configuration');
  for (const instrument of Object.values(value.instruments)) {
    exact(instrument, ['collateral_bps', 'participation_bps', 'fee_bps'], 'instrument');
    int(instrument.collateral_bps, 'collateral bps', 0, 10000);
    int(instrument.participation_bps, 'participation bps', 1, 10000);
    int(instrument.fee_bps, 'fee bps', 0, 10000);
  }
  if (!isMap(value.scenarios) || !Object.keys(value.scenarios).length || Object.keys(value.scenarios).length > 32) invalid('scenarios: expected 1 to 32 scenarios');
  const downside = new Set<string>();
  for (const [name, shocks] of Object.entries(value.scenarios)) {
    token(name, 'scenario');
    exact(shocks, symbols, 'scenario shocks');
    for (const [sym, shock] of Object.entries(shocks)) if (int(shock, 'shock bps', -10000, 10000) < 0) downside.add(sym);
  }
  if (downside.size !== symbols.length) invalid('at least one downside shock is required for every instrument');
  exact(value.limits, [...Object.values(limitsForMetric), 'min_cash_cents', 'min_available_collateral_cents'], 'limits');
  for (const [k, v] of Object.entries(value.limits)) int(v, k);
}
function orders(value: unknown, allowed: string[], label: string, maximum: number, minimum = 0): asserts value is GateOrder[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) invalid(label + ': order count out of bounds');
  for (const leg of value) {
    exact(leg, ['symbol', 'delta_units'], label);
    if (typeof leg.symbol !== 'string' || !allowed.includes(leg.symbol)) invalid('instrument_not_allowed');
    if (int(leg.delta_units, 'delta units', -maxField) === 0) invalid('zero-sized order');
  }
}
export function checkGateFrame(value: unknown, policy: GatePolicy): asserts value is GateFrame {
  exact(value, ['request_id', 'as_of', 'snapshot', 'pending', 'proposal'], 'frame');
  token(value.request_id, 'request ID');
  const current = utc(value.as_of, 'as of');
  const snap = value.snapshot;
  exact(snap, ['observed_at', 'reconciled', 'cash_cents', 'positions', 'market'], 'snapshot');
  if (snap.reconciled !== true) invalid('snapshot_not_reconciled');
  const age = current - utc(snap.observed_at, 'snapshot time');
  if (age < 0n) invalid('snapshot_from_future');
  if (age > BigInt(policy.max_age_seconds) * 1000000n) invalid('snapshot_stale');
  int(snap.cash_cents, 'settled unencumbered cash');
  if (!isMap(snap.positions) || Object.keys(snap.positions).some(s => !policy.allowed.includes(s))) invalid('position outside policy whitelist');
  for (const v of Object.values(snap.positions)) int(v, 'position units');
  orders(value.pending, policy.allowed, 'pending', 8);
  const proposal = value.proposal;
  exact(proposal, ['mode', 'legs'], 'proposal');
  if (proposal.mode !== 'standard' && proposal.mode !== 'reduce_only') invalid('unknown proposal mode');
  orders(proposal.legs, policy.allowed, 'proposal legs', 8 - value.pending.length, 1);
  const active = [...Object.keys(snap.positions), ...[...value.pending, ...proposal.legs].map(o => o.symbol)];
  const market = snap.market;
  if (!isMap(market) || active.some(s => !Object.prototype.hasOwnProperty.call(market, s)) ||
      Object.keys(market).some(s => !policy.allowed.includes(s))) invalid('missing or unapproved market data');
  for (const quote of Object.values(market)) {
    exact(quote, ['mark_cents', 'adv_cents', 'buy_ceiling_cents'], 'market data');
    const mark = int(quote.mark_cents, 'mark', 1);
    int(quote.adv_cents, 'stressed daily dollar volume', 1);
    int(quote.buy_ceiling_cents, 'buy execution ceiling', mark);
  }
}
