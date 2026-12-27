import type { Faction, Signal, Sweep, CircuitBreaker, Sentiment, AuditEntry } from './types';

export type DashboardData = {
  factions: Faction[];
  signals: Signal[];
  sweeps: Sweep[];
  breakers: CircuitBreaker[];
  sentiment: Sentiment | null;
  audit: AuditEntry[];
};

export const MALFORMED_DASHBOARD = 'Dashboard data was malformed; showing the last successful read.';

const LIST_KEYS = ['factions', 'signals', 'sweeps', 'breakers', 'audit'] as const;

/**
 * Validates the binance-feed /dashboard-data body before it reaches state. An HTTP 200 with a partial or error
 * body used to put `undefined` into state and crash the Command Center, Dashboard, Table View and Operations
 * panels. A missing list is rejected rather than treated as empty, so an outage can never look like "no trades".
 */
export function parseDashboardData(body: unknown): DashboardData {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error(MALFORMED_DASHBOARD);
  const data = body as Record<string, unknown>;
  for (const key of LIST_KEYS) if (!Array.isArray(data[key])) throw new Error(MALFORMED_DASHBOARD);
  const sentiment = data.sentiment ?? null;
  if (sentiment !== null && (typeof sentiment !== 'object' || Array.isArray(sentiment))) throw new Error(MALFORMED_DASHBOARD);
  return {
    factions: data.factions as Faction[],
    signals: data.signals as Signal[],
    sweeps: data.sweeps as Sweep[],
    breakers: data.breakers as CircuitBreaker[],
    sentiment: sentiment as Sentiment | null,
    audit: data.audit as AuditEntry[],
  };
}
