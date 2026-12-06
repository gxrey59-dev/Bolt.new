import { useCallback, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

const labels = {
  superteam: 'Superteam scout',
  moltjobs: 'MoltJobs scout',
  taskmarket: 'TaskMarket scout',
  escrow_proof: 'Escrow proof',
  pit_watchdog: 'Pit watchdog',
};
const engineIds = Object.keys(labels) as (keyof typeof labels)[];
const outcomes = {
  scheduled: 'Scheduled', queued: 'Queued', complete: 'Complete', retry: 'Retry scheduled',
  failed: 'Failed', no_candidates: 'No candidates', unknown: 'Unknown',
};
const clocks = {
  running: 'Clock running', failed: 'Clock failed', stale: 'Clock stale', unknown: 'Clock unknown',
};

type EngineStatus = {
  id: keyof typeof labels;
  outcome: keyof typeof outcomes;
  observedAt: string | null;
  clock: keyof typeof clocks;
  tickAt: string | null;
};
type Snapshot = { version: 1; checkedAt: string; engines: EngineStatus[] };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasKey<T extends object>(value: T, key: unknown): key is keyof T {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(value, key);
}

function date(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isEngine(value: unknown): value is EngineStatus {
  return record(value) && hasKey(labels, value.id) && hasKey(outcomes, value.outcome)
    && hasKey(clocks, value.clock) && (value.observedAt === null || date(value.observedAt))
    && (value.tickAt === null || date(value.tickAt));
}

function isSnapshot(value: unknown): value is Snapshot {
  return record(value) && value.version === 1 && date(value.checkedAt)
    && Array.isArray(value.engines) && value.engines.length === engineIds.length
    && value.engines.every(isEngine) && new Set(value.engines.map(row => row.id)).size === engineIds.length;
}

const formatTime = (value: string) => new Date(value).toLocaleString();

export default function FiveEngineStatus() {
  const [status, setStatus] = useState<{ snapshot: Snapshot | null; unavailable: boolean }>({
    snapshot: null, unavailable: false,
  });
  const read = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc('rise_engine_status', undefined, { get: true })
        .abortSignal(AbortSignal.timeout(10_000));
      if (error || !isSnapshot(data)) throw new Error('Engine status unavailable');
      setStatus({ snapshot: data, unavailable: false });
    } catch {
      setStatus(previous => ({ ...previous, unavailable: true }));
    }
  }, []);
  useVisibilityPolling(read, 30_000);

  const { snapshot, unavailable } = status;
  return (
    <div className="space-y-2 border-t border-zinc-800 pt-3 text-sm" aria-live="polite">
      <h4 className="font-semibold text-zinc-100">Five headless engines</h4>
      {unavailable && <p role="alert" className="text-amber-300">{snapshot
        ? 'Refresh failed. Showing stale data from the last successful read.'
        : 'Engine status unavailable.'}</p>}
      {!snapshot && !unavailable && <p className="text-zinc-400">Loading engine status…</p>}
      {snapshot && <>
        <p className="text-xs text-zinc-400">Snapshot <time dateTime={snapshot.checkedAt}>{formatTime(snapshot.checkedAt)}</time></p>
        <ul className="space-y-1">
          {snapshot.engines.map(({ id, outcome, observedAt, clock, tickAt }) => (
            <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-zinc-800/60 py-1 first:border-t-0">
              <span className="text-zinc-200">{labels[id]}</span>
              <span className={outcome === 'failed' || clock !== 'running' ? 'text-amber-300' : 'text-zinc-400'}>
                {outcomes[outcome]} · {clocks[clock]}
              </span>
              <span className="w-full text-xs text-zinc-400">
                Observed {observedAt ? <time dateTime={observedAt}>{formatTime(observedAt)}</time> : 'unknown'}
                {' · '}Tick {tickAt ? <time dateTime={tickAt}>{formatTime(tickAt)}</time> : 'unknown'}
              </span>
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}
