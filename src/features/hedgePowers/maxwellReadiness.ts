import { MAXWELL_POLICY } from './maxwellFixtures.ts';
import type { HedgeMarketSnapshot } from './market.ts';
import type { PowerResult } from '../xmen/types.ts';

export function assessMaxwellReadiness(snapshot: HedgeMarketSnapshot, now: number) {
  const observedAt = snapshot.state === 'verified' ? snapshot.observedAt : null;
  const age = observedAt ? now - Date.parse(observedAt) : NaN;
  const validClock = Number.isFinite(age) && age >= 0;
  const limit = MAXWELL_POLICY.max_age_seconds;
  const fresh = snapshot.state === 'verified' && validClock && age <= limit * 1000;
  const ageSeconds = validClock ? age / 1000 : null;
  const reasons = [
    snapshot.state === 'unavailable' ? snapshot.reason
      : !validClock ? 'The public market observation has an invalid or future timestamp.'
      : fresh ? 'The public market close falls within the ' + limit + '-second freshness window.'
      : 'The public market close is older than the ' + limit + '-second freshness window.',
    'A reconciled portfolio with settled cash, positions and pending orders has not been supplied.',
    'The public feed covers BTC/USD and ETH/USD. Fixture policy permits LIQ and THIN only.',
  ];
  // An arena shield is a defensive preview derived solely from this public observation.
  // It carries no decision authority and cannot consume a player turn.
  const shield: PowerResult | null = fresh && snapshot.state === 'verified' && snapshot.sources.length > 0 ? {
    id: 'shield', state: 'verified', observedAt, sources: [...snapshot.sources],
    signal: Math.round(age / 1000), summary: 'Checked the age of the public market close against the risk gate window.', details: reasons,
  } : null;
  return { action: 'VETO' as const, source: snapshot.source, observedAt, fetchedAt: snapshot.fetchedAt,
    checkedAt: new Date(now).toISOString(), ageSeconds, reasons, shield };
}
