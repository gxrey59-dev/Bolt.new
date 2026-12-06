import { useEffect, useId, useState } from 'react';
import { vaultCall } from '../api';

interface LedgerScore {
  verifiedOrdersRevenueUsd: number;
  verifiedOrdersCount: number;
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function isLedgerScore(value: LedgerScore | null): value is LedgerScore {
  return value !== null
    && Number.isFinite(value.verifiedOrdersRevenueUsd) && value.verifiedOrdersRevenueUsd >= 0
    && Number.isSafeInteger(value.verifiedOrdersCount) && value.verifiedOrdersCount >= 0;
}

export function RevenueScore({ revision }: { revision: number }) {
  const titleId = useId();
  const [score, setScore] = useState<LedgerScore | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    setStatus('loading');
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const next = await vaultCall<LedgerScore>('revenue-score', undefined, AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]));
        if (!isLedgerScore(next)) throw new Error('Invalid ledger score');
        if (!abort.signal.aborted) { setScore(next); setStatus('ready'); }
      } catch {
        if (!abort.signal.aborted) { setScore(null); setStatus('unavailable'); }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(refresh, 30_000);
      }
    }
    void refresh();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [revision]);

  return (
    <section aria-labelledby={titleId} className="rounded-xl border border-emerald-400/30 bg-emerald-950/25 p-5">
      <h2 id={titleId} className="text-sm font-semibold uppercase tracking-wider text-emerald-300">Verified revenue score</h2>
      <div role="status" className="mt-2 font-mono text-3xl font-bold text-white">
        {score ? usd.format(score.verifiedOrdersRevenueUsd) : status === 'unavailable' ? 'Unavailable' : 'Checking ledger…'}
      </div>
      <p className="mt-2 text-sm text-zinc-300">
        {score ? `${score.verifiedOrdersCount} settled ${score.verifiedOrdersCount === 1 ? 'order' : 'orders'} · gross Base USDC checkout receipts` : 'Waiting for the checkout ledger.'}
      </p>
      <p className="mt-1 text-xs text-zinc-400">Not profit or a withdrawable balance. Plays, deposits and wallet value do not add revenue.</p>
    </section>
  );
}
