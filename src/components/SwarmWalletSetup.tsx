import { useCallback, useState } from 'react';
import { Wallet } from 'lucide-react';
import { callWallet, type SwarmStatus } from '@/lib/swarmWallet';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

export default function SwarmWalletSetup() {
  const [status, setStatus] = useState<SwarmStatus | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const next = await callWallet('status', { signal: AbortSignal.timeout(12_000) });
      setStatus(next);
      setError('');
    } catch (issue) {
      setStatus(null);
      setError(issue instanceof Error ? issue.message : 'Wallet status unavailable.');
    }
  }, []);
  useVisibilityPolling(refresh, 30_000);
  return (
    <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold text-zinc-100"><Wallet size={20} /> Swarm Wallet</h2>
      <p className="text-sm text-zinc-400">Read-only monitoring for the approved Polygon wallet. No managed wallet is used. For eligible Base revenue, open Revenue Sweep.</p>
      {error ? <p role="alert" className="text-sm text-amber-300">{error}</p> : !status ? <p role="status">Loading owner wallet…</p> : status.wallet ? (
        <>
          <p className="break-all font-mono text-sm text-zinc-200">{status.wallet.address}</p>
          {status.balances ? <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{status.balances.map(({ symbol, amount }) => <div key={symbol} className="rounded-lg bg-zinc-950 p-3"><dt className="text-xs text-zinc-400">{symbol}</dt><dd className="break-all text-zinc-100">{amount}</dd></div>)}</dl>
            : <p role="status" className="text-sm text-amber-300">{status.error ?? 'Polygon balances unavailable.'}</p>}
          {status.checkedAt && <p className="text-xs text-zinc-400">Checked {new Date(status.checkedAt).toLocaleString()}</p>}
        </>
      ) : <p role="status">No approved owner wallet configured.</p>}
      <button type="button" onClick={() => void refresh()} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm text-zinc-200">Refresh balances</button>
    </section>
  );
}
