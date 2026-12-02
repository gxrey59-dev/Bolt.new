import { AlwaysWinVaultGame } from './components/AlwaysWinVaultGame';

export default function PlayVault() {
  return <main className="mx-auto min-h-screen max-w-[1500px] bg-zinc-950 px-4 py-6 text-zinc-100 sm:px-8">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-pink-300">RISE Financial Vault</p>
        <h1 className="mt-1 text-2xl font-bold">Strategy Table</h1>
        <p className="mt-1 text-sm text-zinc-300">Game points only. No deposits, payouts, or revenue credit.</p>
      </div>
      <a href="#overview" className="rounded-lg border border-zinc-600 px-3 py-2 text-sm font-semibold hover:border-pink-300">Operator workspace</a>
    </header>
    <AlwaysWinVaultGame />
  </main>;
}
