import { VaultMoneyStats } from './VaultMoneyStats';
import { Lock, ShieldCheck } from 'lucide-react';
import { MoveRecord, SolverInsight, VaultStats, WinEngineMode } from '../types/game';

interface VaultLedgerPanelProps {
  showMoneyStats: boolean;
  mode: WinEngineMode;
  lastRawRoll: number;
  lastBiasedRoll: number;
  saveSequence: number;
  stats: VaultStats;
  insight: SolverInsight;
  history: MoveRecord[];
}

export function VaultLedgerPanel({
  showMoneyStats,
  mode,
  lastRawRoll,
  lastBiasedRoll,
  saveSequence,
  stats,
  insight,
  history,
}: VaultLedgerPanelProps) {
  return (
    <aside className="flex flex-col rounded-2xl border border-[#E5C17B]/16 bg-[#0D2119] p-6">
      {showMoneyStats && <VaultMoneyStats />}

      {/* Zero-Loss Monotonic Streak Strip */}
      <div className="grid grid-cols-3 gap-3 border-b border-[#E5C17B]/14 py-4">
        <div>
          <div className="text-xs text-[#9AB0A4]">Win Streak</div>
          <div className="mt-1 font-mono text-base font-semibold text-[#34D399] tabular-nums">
            {stats.currentStreak}
          </div>
        </div>
        <div>
          <div className="text-xs text-[#9AB0A4]">Player Losses</div>
          <div className="mt-1 font-mono text-base font-semibold text-[#F5F1E6] tabular-nums">
            {stats.playerLosses}
          </div>
        </div>
        <div>
          <div className="text-xs text-[#9AB0A4]">Win Overrides</div>
          <div className="mt-1 font-mono text-base font-semibold text-[#E5C17B] tabular-nums">
            {stats.overridesTriggered + stats.blundersIntercepted}
          </div>
        </div>
      </div>

      {/* Controlled RNG & Live Win-Condition Inspector */}
      <div className="border-b border-[#E5C17B]/14 py-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F5F1E6]">
            Win-Condition & RNG
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34D399]">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{mode === 'guaranteed-win' ? '100% Player Win' : 'Guided 100% Win'}</span>
          </span>
        </div>

        <div className="mt-2.5 text-sm font-medium text-[#F5F1E6]">{insight.statusLabel}</div>
        <div className="mt-1.5 font-mono text-xs text-[#E5C17B] tabular-nums">
          {insight.formula}
        </div>
        <div className="mt-1.5 font-mono text-xs text-[#A7F3D0] tabular-nums">
          RNG Roll: {lastRawRoll.toFixed(3)} → {lastBiasedRoll.toFixed(3)}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#B8C7BE]">{insight.explanation}</p>
        <div className="mt-2 text-xs text-[#8BA396]">{insight.stateSpaceLabel}</div>
      </div>

      {/* Compact Persisted Move Ledger */}
      <div className="flex-1 pt-5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#C2D1C8]">Persisted Table Ledger</h3>
          <span className="font-mono text-xs text-[#8BA396] tabular-nums">
            {history.length} {history.length === 1 ? 'move' : 'moves'}
          </span>
        </div>

        {history.length === 0 ? (
          <p className="mt-3 text-xs text-[#8BA396]">
            Every turn is saved immediately to dual storage so closing or refreshing the app never
            loses your board or streak.
          </p>
        ) : (
          <ol className="mt-3 max-h-[205px] space-y-2.5 overflow-y-auto pr-1">
            {history.map((entry) => (
              <li
                key={entry.id}
                className="flex items-baseline justify-between gap-3 border-b border-[#E5C17B]/8 pb-2 text-xs last:border-b-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[#8BA396] tabular-nums">
                      {String(entry.turnNumber).padStart(2, '0')}.
                    </span>
                    <span
                      className={`font-semibold ${
                        entry.actor === 'PLAYER' ? 'text-[#E5C17B]' : 'text-[#A7F3D0]'
                      }`}
                    >
                      {entry.actor === 'PLAYER' ? 'You' : 'Sentinel'}
                    </span>
                    <span className="truncate text-[#E4ECE7]">{entry.summary}</span>
                  </div>
                  <div className="mt-0.5 pl-6 font-mono text-[11px] text-[#8BA396] tabular-nums">
                    {entry.mathNote}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Anti-Reset Persistence Footer (replaces destructive Reset button) */}
      <div className="mt-5 flex items-center justify-between gap-3 border-t border-[#E5C17B]/14 pt-4 text-xs text-[#9AB0A4]">
        <span className="inline-flex items-center gap-1.5 text-[#C2D1C8]">
          <Lock className="h-3.5 w-3.5 text-[#D4A843]" />
          <span>Reset Protected</span>
        </span>
        <span className="font-mono text-[11px] text-[#8BA396] tabular-nums">
          Saved #{saveSequence}
          {stats.sessionsRestored > 0 ? ` · Restored ${stats.sessionsRestored}×` : ''}
        </span>
      </div>
    </aside>
  );
}
