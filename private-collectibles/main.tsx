import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import OperatorGate from '@/components/OperatorGate';
import { useOperatorSession } from '@/lib/useOperatorSession';
import { operatorFetch, signOutOperator } from '@/lib/operatorAuth';
import '../src/index.css';

type Edition = { id: string; label: string; rarity: string; supply: number; recordedUnits: number };

export function PrivateCatalog() {
  const [items, setItems] = useState<Edition[]>([]);
  const [message, setMessage] = useState('Reading the private archive…');
  useEffect(() => {
    const signal = new AbortController();
    void (async () => {
      try {
        const response = await operatorFetch('collectibles-owner', { signal: signal.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Archive unavailable.');
        if (!signal.signal.aborted) { setItems(data.catalog); setMessage(''); }
      } catch (err) {
        if (!signal.signal.aborted) setMessage(err instanceof Error ? err.message : 'Archive unavailable.');
      }
    })();
    return () => signal.abort();
  }, []);
  return <div className="space-y-4">
    <button className="rounded border border-zinc-700 px-3 py-2 text-sm" onClick={() => void signOutOperator().catch(() => setMessage('Sign-out failed.'))}>Sign out</button>
    <p className="text-sm text-zinc-400">Archive only. No storefront, images, transactions, or dashboard links.</p>
    {message && <p role="status">{message}</p>}
    <ul className="space-y-2">{items.map(i => <li className="rounded border border-zinc-700 px-3 py-2" key={i.id}>
      {i.label} · {i.recordedUnits}/{i.supply} recorded units
    </li>)}</ul>
  </div>;
}

export function PrivateCollectibles() {
  const { status, retry } = useOperatorSession();
  return <main className="mx-auto max-w-2xl space-y-5 px-4 py-12">
    <h1 className="text-2xl font-semibold text-pink-200">RISE Editions · Private Archive</h1>
    <OperatorGate status={status} onRetry={retry} allowSignup={false}><PrivateCatalog /></OperatorGate>
  </main>;
}

createRoot(document.getElementById('archive')!).render(<PrivateCollectibles />);
