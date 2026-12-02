import { ArrowRight, RotateCcw, Trophy } from 'lucide-react';
import { ARENA_LIST, RoundSummaryData } from '../types/game';

interface RoundSummaryOverlayProps {
  summary: RoundSummaryData;
  streak: number;
  onPlayAgain: () => void;
  onSwitchMode: () => void;
}

export function RoundSummaryOverlay({
  summary,
  streak,
  onPlayAgain,
  onSwitchMode,
}: RoundSummaryOverlayProps) {
  const arenaName = ARENA_LIST.find((a) => a.id === summary.arena)?.name ?? 'Vault';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="round-summary-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#E5C17B]/28 bg-[#0D2119] p-7 shadow-2xl">
        <div className="flex items-center gap-2.5 text-sm font-medium text-[#D4A843]">
          <Trophy className="h-4 w-4 shrink-0" />
          <span>
            {arenaName} · {summary.mode === 'guaranteed-win' ? 'Always-Win Engine' : 'Guided Mastery'}
          </span>
        </div>

        <h2
          id="round-summary-title"
          className="mt-3 font-display text-3xl font-semibold text-[#F5F1E6] [text-wrap:balance]"
        >
          {summary.headline}
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-[#C2D1C8]">Round finished. No money was earned or moved by playing.</p>
        <div className="mt-4 flex flex-wrap gap-4 text-xs text-[#9AB0A4] tabular-nums">
          <span>Win streak: {streak}</span>
          <span>Turns played: {summary.movesPlayed}</span>
          <span>Overrides: {summary.overridesUsed}</span>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onPlayAgain}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#D4A843] px-5 py-2.5 text-sm font-semibold text-[#091812] transition-colors duration-150 hover:bg-[#E5BC5E] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C17B]"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Next Guaranteed Round</span>
          </button>

          <button
            type="button"
            onClick={onSwitchMode}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5C17B]/25 px-4 py-2.5 text-sm font-medium text-[#E8DFC8] transition-colors duration-150 hover:border-[#D4A843] hover:text-[#F5F1E6] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D4A843]"
          >
            <span>
              {summary.mode === 'guaranteed-win' ? 'Try Guided Mastery' : 'Use Always-Win'}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
