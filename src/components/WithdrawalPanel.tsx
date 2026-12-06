import { useState } from 'react';
import { Wallet, ShieldAlert } from 'lucide-react';
import { operatorFetch } from '@/lib/operatorAuth';

export default function WithdrawalPanel() {
  const [status,setStatus]=useState('Not reconciled');
  const [busy,setBusy]=useState(false);
  async function reconcile(){
    setBusy(true);
    try {
      const res=await operatorFetch('omni-earnings-reconcile',{method:'GET'});
      const data=await res.json();
      if(!res.ok||!Array.isArray(data.receipts)) throw new Error('Provider reconciliation unavailable');
      setStatus(data.receipts.length+' verified historical receipts in this scan. Current withdrawable funds not verified.');
    } catch { setStatus('Reconciliation unavailable; withdrawals remain disabled.'); }
    finally {setBusy(false);}
  }
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold text-zinc-100"><Wallet className="h-5 w-5 text-emerald-400" /> OMNI Revenue Vault</h2>
      <div className="rounded-lg bg-zinc-950 p-5"><p className="text-sm text-zinc-400">Available earned funds</p><p className="text-3xl text-zinc-100">Unverified</p><p role="status" className="mt-2 text-sm text-zinc-400">{status}</p></div>
      <button type="button" disabled={busy} onClick={()=>{void reconcile();}} className="rounded-lg border border-zinc-700 px-4 py-2 text-zinc-200">{busy?'Reconciling…':'Reconcile Stripe receipts'}</button>
      <p className="flex items-center gap-2 text-sm text-amber-300"><ShieldAlert className="h-5 w-5"/> Binance holdings excluded. Historical receipts are not current payout balances.</p>
      <a href="#vault" className="inline-block rounded-lg border border-emerald-400/30 px-4 py-2 text-sm text-emerald-300">Open wallet-signed Base USDC sweeps</a>
    </section>
  );
}
