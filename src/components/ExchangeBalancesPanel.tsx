import { useCallback, useState } from 'react';
import { Scale, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import { operatorFetch } from '@/lib/operatorAuth';

// Stage 1 read-only intake. Amounts are exact strings from the exchange; never parsed to floats.
interface Balance { exchange: string; asset: string; free: string; locked: string; total: string }
interface ExchangeReport {
  exchange: string;
  status: 'ok' | 'unavailable';
  reason: string | null;
  detail: string | null;
  readOnlyVerified: boolean;
  fetchedAt: string;
}
interface IntakeResult {
  status: 'ok' | 'partial' | 'unavailable';
  balances: Balance[];
  exchanges: ExchangeReport[];
  fetchedAt: string;
  error?: string;
}

const NAMES: Record<string, string> = { binance_us: 'Binance.US', coinbase: 'Coinbase' };
const REASONS: Record<string, string> = {
  not_configured: 'Read-only key not set',
  auth_failed: 'Key rejected',
  key_not_read_only: 'Key can trade or transfer — refused',
  rate_limited: 'Rate limited',
  timeout: 'Timed out',
  network_error: 'Unreachable',
  exchange_error: 'Exchange error',
  invalid_response: 'Unreadable response',
};
const TONE = {
  ok: 'bg-emerald-500/15 text-emerald-400',
  partial: 'bg-amber-500/15 text-amber-400',
  unavailable: 'bg-red-500/15 text-red-400',
} as const;

export default function ExchangeBalancesPanel() {
  const [result, setResult] = useState<IntakeResult | null>(null);
  const [fetchError, setFetchError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await operatorFetch('exchange-balances/balances');
      const data = (await res.json()) as IntakeResult;
      if (!data || !Array.isArray(data.balances) || !Array.isArray(data.exchanges)) throw new Error('bad shape');
      setResult(data);
      setFetchError('');
    } catch {
      // Keep nothing stale on screen: a failed read shows as unavailable, not as old numbers.
      setResult(null);
      setFetchError('Balance intake is not reachable. It may not be deployed yet.');
    }
  }, []);

  useVisibilityPolling(load, 60_000);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5" aria-label="Exchange balances">
      <div className="mb-4 flex items-center gap-2">
        <Scale className="h-4 w-4 text-cyan-400" />
        <h2 className="text-sm font-semibold text-zinc-200">Exchange Balances</h2>
        <span className="text-[10px] font-bold uppercase text-zinc-500">Read-only · Stage 1</span>
        <span role="status" className={`ml-auto rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${
          result ? TONE[result.status] : fetchError ? TONE.unavailable : 'bg-zinc-800 text-zinc-500'}`}>
          {result ? result.status : fetchError ? 'unavailable' : 'checking'}
        </span>
      </div>

      {fetchError && <p className="mb-3 text-xs text-red-400">{fetchError}</p>}

      {result && (
        <>
          <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {result.exchanges.map(e => (
              <div key={e.exchange} className="rounded-lg border border-zinc-800 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-200">{NAMES[e.exchange] ?? e.exchange}</span>
                  <span className={`text-[10px] font-bold uppercase ${e.status === 'ok' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {e.status === 'ok' ? 'Live' : REASONS[e.reason ?? ''] ?? 'Unavailable'}
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1 text-[11px] text-zinc-500">
                  {e.readOnlyVerified
                    ? <><ShieldCheck className="h-3 w-3 text-emerald-400" aria-hidden="true" />Read-only confirmed by exchange</>
                    : <><ShieldQuestion className="h-3 w-3 text-amber-400" aria-hidden="true" />Read-only not verified</>}
                </p>
                {e.status !== 'ok' && e.detail && <p className="mt-1 text-[11px] text-zinc-500">{e.detail}</p>}
              </div>
            ))}
          </div>

          {result.balances.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase text-zinc-500">
                  <tr><th className="py-1 pr-3">Exchange</th><th className="py-1 pr-3">Asset</th>
                    <th className="py-1 pr-3 text-right">Free</th><th className="py-1 pr-3 text-right">Locked</th><th className="py-1 text-right">Total</th></tr>
                </thead>
                <tbody className="font-mono text-zinc-300">
                  {result.balances.map(b => (
                    <tr key={`${b.exchange}:${b.asset}`} className="border-t border-zinc-800">
                      <td className="py-1.5 pr-3 font-sans text-zinc-400">{NAMES[b.exchange] ?? b.exchange}</td>
                      <td className="py-1.5 pr-3 font-sans font-semibold">{b.asset}</td>
                      <td className="py-1.5 pr-3 text-right">{b.free}</td>
                      <td className="py-1.5 pr-3 text-right">{b.locked}</td>
                      <td className="py-1.5 text-right text-zinc-100">{b.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">No balances to show. Unavailable exchanges never show placeholder numbers.</p>
          )}
          <p className="mt-3 text-[10px] text-zinc-600">Read {new Date(result.fetchedAt).toLocaleTimeString()} · refreshes every minute</p>
        </>
      )}
    </section>
  );
}
