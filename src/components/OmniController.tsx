import { useCallback, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

interface Result {
  action: string | null;
  nextRunAt: string;
  pending: boolean;
  failures: number;
  lastSuccessAt: string | null;
  latestOutcome: 'queued' | 'complete' | 'retry' | null;
  latestEvidence: {
    listingsChecked: number;
    reviewCandidates: { slug: string; title: string; token: string; reward: number; deadline: string }[];
  } | null;
}
const time = (value: string) => new Date(value).toLocaleString();

export default function OmniController() {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState(false);
  const [running, setRunning] = useState(false);
  const inFlight = useRef(false);
  const read = useCallback(async (run = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (run) setRunning(true);
    try {
      const response = await supabase.rpc('rise_omni_control', { run_now: run }).abortSignal(AbortSignal.timeout(10_000));
      if (response.error || typeof response.data?.pending !== 'boolean' || !Number.isSafeInteger(response.data?.failures)) throw new Error();
      setResult(response.data);
      setError(false);
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  }, []);
  const poll = useCallback(() => read(), [read]);
  useVisibilityPolling(poll, result?.pending ? 5_000 : 30_000);
  const summary = result?.pending ? 'Waiting for opportunity provider'
    : result?.failures ? 'Provider unavailable · retry scheduled'
      : result?.lastSuccessAt ? 'Scan complete' : 'Waiting for first run';
  return (
    <section className="space-y-3 rounded-xl border border-zinc-800 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-zinc-100">Omni controller</h3>
        <button type="button" onClick={() => void read(true)} disabled={running || result?.pending}
          className="rounded-lg border border-zinc-700 px-3 py-2 text-sm text-zinc-100 disabled:opacity-50">
          {running ? 'Requesting…' : 'Queue opportunity scan'}
        </button>
      </div>
      <p className="text-sm text-zinc-400">Scouts opportunities, saves run history, and retries failed reads. It does not submit applications or move funds.</p>
      {error && <p role="alert" className="text-sm text-amber-300">Controller status unavailable. Any results below are from the last successful read.</p>}
      <div aria-live="polite" className="space-y-2 text-sm">
        {result ? <>
          <p className="text-zinc-200">{summary}</p>
          {!result.pending && <p className="text-zinc-400">Next automatic scan {time(result.nextRunAt)}</p>}
          {result.lastSuccessAt && <p className="text-zinc-400">Last completed {time(result.lastSuccessAt)}</p>}
          {result.latestEvidence && <p className="text-zinc-400">Last completed scan checked {result.latestEvidence.listingsChecked} listings and found {result.latestEvidence.reviewCandidates.length} shortlisted for review.</p>}
        </> : !error && <p className="text-zinc-400">Loading controller status…</p>}
      </div>
      {result?.latestEvidence && result.latestEvidence.reviewCandidates.length > 0 && (
        <ul className="space-y-2">
          {result.latestEvidence.reviewCandidates.map(({ slug, title, token, reward, deadline }) => (
            <li key={slug} className="rounded-md bg-zinc-950 p-3 text-sm text-zinc-200">{title} · {reward} {token} listed · deadline {time(deadline)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
