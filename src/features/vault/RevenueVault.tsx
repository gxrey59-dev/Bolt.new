import { useState } from 'react';
import { RevenueScore } from './components/RevenueScore';
import { Fingerprint, Layers3 } from 'lucide-react';
import { AlwaysWinVaultGame } from './components/AlwaysWinVaultGame';
import { CheckoutReceipts } from './components/CheckoutReceipts';

export default function RevenueVault() {
  const [ledgerRevision, setLedgerRevision] = useState(0);
  return <div className="space-y-5">
    <header className="relative overflow-hidden rounded-2xl border border-pink-400/25 bg-gradient-to-br from-pink-950/35 via-zinc-950 to-emerald-950/30 p-6 sm:p-9">
      <p className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-pink-300"><Fingerprint size={16} /> RISE / Operator access</p>
      <h1 className="mt-2 text-3xl font-black tracking-tight text-zinc-100 sm:text-4xl">Revenue Vault</h1>
      <p className="mt-2 max-w-xl text-sm text-zinc-300">The revenue score comes from finalized buyer payments. The strategy table tracks moves and wins separately.</p>
      <a href="#play" className="relative mt-4 inline-block rounded-lg border border-zinc-600 px-3 py-2 text-sm font-semibold text-zinc-100 hover:border-pink-300">Open standalone strategy table</a>
      <a href="https://autonomous-income-game.onrender.com/pay" className="relative ml-2 mt-4 inline-block rounded-lg border border-zinc-600 px-3 py-2 text-sm font-semibold text-zinc-100 hover:border-pink-300">Open buyer checkout</a>
      <Layers3 aria-hidden className="pointer-events-none absolute -bottom-8 -right-8 h-40 w-40 rotate-12 text-pink-300/10" />
    </header>
    <RevenueScore revision={ledgerRevision} />
    <CheckoutReceipts onSettlement={() => setLedgerRevision(n => n + 1)} />
    <AlwaysWinVaultGame showMoneyStats operator />
  </div>;
}
