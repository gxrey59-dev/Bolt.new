import { useState } from 'react';
import { CreditCard } from 'lucide-react';
import { vaultCall } from '../api';

type Invoice = { id: string; recipient: string; amount: string };
const field = 'mt-1 block w-full rounded bg-zinc-950 px-3 py-2 text-zinc-100 ring-1 ring-zinc-800';
const button = 'rounded bg-pink-300 px-3 py-2 font-semibold text-zinc-950 disabled:opacity-50';

export function CheckoutReceipts({ onSettlement }: { onSettlement: () => void }) {
  const [payer, setPayer] = useState('');
  const [price, setPrice] = useState('');
  const [title, setTitle] = useState('');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [id, setId] = useState('');
  const [hash, setHash] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  function run(fn: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    void fn().catch(e => setStatus(e instanceof Error ? e.message : 'Request unavailable.'))
      .finally(() => setBusy(false));
  }
  return <details className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm">
    <summary className="cursor-pointer font-semibold text-zinc-100"><CreditCard className="mr-2 inline" size={16} /> Base USDC checkout receipts</summary>
    <p className="mt-2 max-w-xl text-xs text-zinc-400">Issue invoices only for real external buyers. Send the exact amount, recipient and network to the buyer. The ledger records nothing until the original transfer is finalized and verified.</p>
    <div className="mt-4 grid gap-5 lg:grid-cols-2">
      <form className="space-y-2" onSubmit={e => {
        e.preventDefault();
        run(async () => {
          const result = await vaultCall<Invoice>('issue', { payer, price, title });
          setInvoice(result);
          setId(result.id);
          setStatus('Invoice issued. No money recorded.');
        });
      }}>
        <label className="block text-xs">Service description<input className={field} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} required /></label>
        <label className="block text-xs">Buyer’s Base wallet<input className={field} maxLength={42} value={payer} onChange={e => setPayer(e.target.value)} required /></label>
        <label className="block text-xs">Invoice price in USD<input className={field} inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} required /></label>
        <button className={button} disabled={busy}>Create invoice</button>
      </form>
      <form className="space-y-2" onSubmit={e => {
        e.preventDefault();
        run(async () => {
          const result = await vaultCall<{ message: string }>('settle', { id, txHash: hash });
          setStatus(result.message);
          onSettlement();
        });
      }}>
        <label className="block text-xs">Invoice ID<input className={field} maxLength={36} value={id} onChange={e => setId(e.target.value)} required /></label>
        <label className="block text-xs">Submitted Base transaction hash<input className={field} maxLength={66} value={hash} onChange={e => setHash(e.target.value)} required /></label>
        <button className={button} disabled={busy}>Verify finalized payment</button>
      </form>
    </div>
    {invoice && <p className="mt-4 break-all rounded border border-emerald-400/30 p-3 text-xs">Invoice {invoice.id} · Send exactly {invoice.amount} USDC on Base mainnet to {invoice.recipient}. Do not round the amount.</p>}
    {status && <p role="status" className="mt-2 text-xs text-zinc-200">{status}</p>}
  </details>;
}
