import { AlwaysWinVaultGame } from './components/AlwaysWinVaultGame';

import { PaidJobStatus } from './components/PaidJobStatus';

export default function PlayVault({ operator, onReturn }: { operator: boolean; onReturn?: () => void }) {
  const Container = onReturn ? 'section' : 'main';
  return <Container id="main-content" className="mx-auto min-h-screen max-w-[1500px] bg-zinc-950 px-4 py-6 text-zinc-100 sm:px-8">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-pink-300">RISE Financial Vault</p>
        <h1 className="mt-1 text-2xl font-bold">Strategy Table</h1>
        <p className="mt-1 text-sm text-zinc-300">Three strategy arenas with buyer offers, paid-work scouting and a verified checkout score.</p>
      </div>
      <a href="#pit-lane" className="rounded-lg border border-zinc-600 px-3 py-2 text-sm font-semibold hover:border-pink-300"
        onClick={(event) => {
          if (!onReturn || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onReturn();
        }}>Operator workspace</a>
    </header>
    <PaidJobStatus />
    <AlwaysWinVaultGame operator={operator} />
  </Container>;
}
