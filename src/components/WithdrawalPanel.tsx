import { Wallet, ShieldAlert } from 'lucide-react';

export default function WithdrawalPanel() {
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold text-zinc-100">
        <Wallet className="h-5 w-5 text-emerald-400" /> OMNI Revenue Vault
      </h2>
      <div className="rounded-lg bg-zinc-950 p-5">
        <p className="text-sm text-zinc-400">Verified settled earnings</p>
        <p className="text-3xl font-semibold text-zinc-100">Unavailable</p>
        <p className="mt-2 text-sm text-zinc-400">No reconciled earnings provider is connected to this withdrawal screen.</p>
      </div>
      <p role="status" className="flex items-center gap-2 text-sm text-amber-300">
        <ShieldAlert className="h-5 w-5 shrink-0" />
        Binance holdings are excluded. Pending rewards and estimated profits are not withdrawable earnings.
      </p>
      <button type="button" disabled className="w-full rounded-lg bg-zinc-800 p-3 text-zinc-500 cursor-not-allowed">
        Withdraw verified earnings — unavailable
      </button>
      <p className="text-sm text-zinc-400">Payouts require a dedicated earnings provider, verified receipts and owner approval. No exchange fallback.</p>
    </section>
  );
}
