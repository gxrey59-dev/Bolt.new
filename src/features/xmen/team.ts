import type { PowerId, PowerResult } from './types.ts';

export function combineTeamReadings(roles: readonly PowerId[], results: PowerResult[], lead: PowerId): PowerResult {
  const matched = roles.map(id => results.find(result => result.id === id));
  const verified = matched.filter((r): r is PowerResult => !!r && r.state === 'verified' && !!r.observedAt &&
    Number.isFinite(Date.parse(r.observedAt)) && Number.isSafeInteger(r.signal) && (r.signal ?? -1) >= 0 && r.sources.length > 0);
  const complete = roles.length > 0 && verified.length === roles.length && roles.includes(lead);
  const details = results.map(r => r.summary);
  const sources = [...new Set(results.flatMap(r => r.sources))];
  if (!complete) return { id: lead, state: matched.some(r => !r || r.state === 'unavailable') ? 'unavailable' : 'stale',
    observedAt: null, signal: null, sources, details, summary: verified.length + ' of ' + roles.length + ' team readings verified. The team effect needs every reading.' };
  return { id: lead, state: 'verified', sources, details,
    observedAt: verified.map(r => r.observedAt!).sort()[0],
    signal: verified.reduce((sum, result) => (sum + result.signal!) % 1_000_001, 0),
    summary: 'All ' + roles.length + ' team readings verified.' };
}
