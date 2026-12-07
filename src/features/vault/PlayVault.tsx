import { useCallback, useState } from 'react';
import { AlwaysWinVaultGame } from './components/AlwaysWinVaultGame';

import { PaidJobStatus } from './components/PaidJobStatus';
import {
  DEFAULT_GOD_CONTROLS,
  GodGamePanel,
  handleGodRoundWin,
  loadGodBadge,
  loadGodBoard,
  loadGodFlag,
  saveGodFlag,
  type GodGameControls,
} from '@/features/overseer/GodGame';
import type { GodLeaderboardEntry } from '@/features/overseer/overseer';

export default function PlayVault({ operator, onReturn }: { operator: boolean; onReturn?: () => void }) {
  const Container = onReturn ? 'section' : 'main';
  const [godControls, setGodControls] = useState<GodGameControls>(() => ({
    ...DEFAULT_GOD_CONTROLS,
    enabled: operator && loadGodFlag(),
  }));
  const [godBoard, setGodBoard] = useState<GodLeaderboardEntry[]>(loadGodBoard);
  const [godBadge, setGodBadge] = useState<string | null>(loadGodBadge);
  const [godMessage, setGodMessage] = useState('');

  const changeGodControls = useCallback((next: GodGameControls) => {
    setGodControls(next);
    saveGodFlag(next.enabled);
  }, []);

  const handleRoundWin = useCallback(
    (info: { arena: string; moves: number; mode: string }) => {
      handleGodRoundWin(info, godControls, {
        board: godBoard,
        onBoardChange: setGodBoard,
        onBadgeChange: setGodBadge,
        onChange: changeGodControls,
        onMessage: setGodMessage,
      });
    },
    [godControls, godBoard, changeGodControls],
  );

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
    {operator && (
      <div className="mb-5">
        <GodGamePanel
          operator={operator}
          controls={godControls}
          onChange={changeGodControls}
          board={godBoard}
          badge={godBadge}
          message={godMessage}
          onMessage={setGodMessage}
        />
      </div>
    )}
    <AlwaysWinVaultGame operator={operator} god={{ ...godControls, onRoundWin: handleRoundWin }} />
  </Container>;
}
