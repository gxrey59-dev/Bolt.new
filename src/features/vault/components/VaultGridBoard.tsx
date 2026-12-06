import { useState } from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import {
  CHOMP_ALARM_COL,
  CHOMP_ALARM_ROW,
  CHOMP_COLS,
  CHOMP_ROWS,
  ChompMove,
  countBarsSwept,
  formatChompCoord,
} from '../engine/chompSolver';

interface VaultGridBoardProps {
  heights: number[];
  disabled: boolean;
  hintMove: ChompMove | null;
  lastMove: ChompMove | null;
  onSelectBar: (row: number, col: number) => void;
}

const ROW_LABELS = ['A', 'B', 'C', 'D', 'E'] as const;

export function VaultGridBoard({
  heights,
  disabled,
  hintMove,
  lastMove,
  onSelectBar,
}: VaultGridBoardProps) {
  const [hovered, setHovered] = useState<ChompMove | null>(null);

  const previewSwept =
    hovered && !disabled && hovered.col < heights[hovered.row]
      ? countBarsSwept(heights, hovered.row, hovered.col)
      : 0;

  const isHoveringAlarm =
    hovered !== null && hovered.row === CHOMP_ALARM_ROW && hovered.col === CHOMP_ALARM_COL;

  return (
    <div className="flex flex-col items-center">
      {/* Live Hover Preview Line (quiet inline text, no pill clutter) */}
      <div className="mb-4 flex min-h-6 items-center justify-center gap-3 text-sm text-[#DCE7DF]">
        {hovered && previewSwept > 0 ? (
          isHoveringAlarm ? (
            <span className="font-medium text-[#FCA5A5]">
              Alarm Bar E1 · Triggers vault lockdown and forfeits round
            </span>
          ) : (
            <>
              <span className="font-medium text-[#F5F1E6]">
                Cut at {formatChompCoord(hovered.row, hovered.col)}
              </span>
              <span aria-hidden="true" className="text-[#E5C17B]/50">
                ·
              </span>
              <span className="font-mono text-[#E5C17B] tabular-nums">
                Sweeps {previewSwept} {previewSwept === 1 ? 'bar' : 'bars'}
              </span>
            </>
          )
        ) : (
          <span className="text-[#B8C7BE]">
            Select any gold bullion bar to sweep it and all bars above and to its right.
          </span>
        )}
      </div>

      {/* Column Headers */}
      <div className="w-full max-w-[660px]">
        <div className="mb-2 grid grid-cols-[28px_repeat(7,minmax(0,1fr))] gap-2 text-center font-mono text-xs text-[#9BB7A8]">
          <div />
          {Array.from({ length: CHOMP_COLS }, (_, col) => (
            <div key={col} className="tabular-nums">
              {col + 1}
            </div>
          ))}
        </div>

        {/* 5x7 Bullion Matrix */}
        <div
          className="space-y-2"
          onMouseLeave={() => setHovered(null)}
        >
          {Array.from({ length: CHOMP_ROWS }, (_, row) => (
            <div
              key={row}
              className="grid grid-cols-[28px_repeat(7,minmax(0,1fr))] items-center gap-2"
            >
              <div className="font-mono text-xs font-medium text-[#9BB7A8] text-center">
                {ROW_LABELS[row]}
              </div>

              {Array.from({ length: CHOMP_COLS }, (_, col) => {
                const isPresent = col < heights[row];
                const isAlarm = row === CHOMP_ALARM_ROW && col === CHOMP_ALARM_COL;
                const isHint =
                  isPresent &&
                  hintMove !== null &&
                  hintMove.row === row &&
                  hintMove.col === col;
                const isLastCut =
                  lastMove !== null && lastMove.row === row && lastMove.col === col;

                const isInSweepPreview =
                  isPresent &&
                  !disabled &&
                  hovered !== null &&
                  hovered.col < heights[hovered.row] &&
                  row <= hovered.row &&
                  col >= hovered.col;

                if (!isPresent) {
                  return (
                    <div
                      key={col}
                      aria-hidden="true"
                      className={`h-13 sm:h-15 rounded-lg border border-dashed transition-opacity duration-200 ${
                        isLastCut
                          ? 'border-[#D4A843]/40 bg-[#081D15]/40'
                          : 'border-[#E5C17B]/10 bg-[#071B13]/30'
                      }`}
                    />
                  );
                }

                return (
                  <button
                    key={col}
                    type="button"
                    disabled={disabled}
                    onMouseEnter={() => setHovered({ row, col })}
                    onFocus={() => setHovered({ row, col })}
                    onClick={() => {
                      setHovered(null);
                      onSelectBar(row, col);
                    }}
                    aria-label={
                      isAlarm
                        ? 'Vault Alarm bar E1 (losing bar)'
                        : `Gold bar ${formatChompCoord(row, col)}`
                    }
                    className={`group relative flex h-13 sm:h-15 flex-col items-center justify-center rounded-lg border text-xs font-semibold transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFBEB] ${
                      disabled ? 'cursor-default' : 'cursor-pointer'
                    } ${
                      isAlarm
                        ? isInSweepPreview
                          ? 'border-[#FCA5A5] bg-gradient-to-b from-[#B91C1C] to-[#7F1D1D] text-[#FEF2F2] -translate-y-0.5 shadow-md'
                          : 'border-[#F87171]/60 bg-gradient-to-b from-[#991B1B] to-[#6B1414] text-[#FEE2E2]'
                        : isInSweepPreview
                        ? 'border-[#FFFBEB] bg-gradient-to-b from-[#F5D689] via-[#E5B852] to-[#B88424] text-[#1A1205] -translate-y-1 shadow-lg'
                        : isHint
                        ? 'border-[#FFFBEB] bg-gradient-to-b from-[#F3D17A] via-[#D9A73B] to-[#9E701B] text-[#1A1205] ring-2 ring-[#FFFBEB]/80 ring-offset-2 ring-offset-[#0B3526]'
                        : 'border-[#F1D58D]/55 bg-gradient-to-b from-[#E7C26B] via-[#C69635] to-[#916618] text-[#1D1506] hover:brightness-105 shadow-sm'
                    }`}
                  >
                    {/* Subtle brushed ingot inner bevel */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-1 rounded-[5px] border ${
                        isAlarm ? 'border-[#FCA5A5]/25' : 'border-[#FFFBEB]/25'
                      }`}
                    />
                    {isAlarm ? (
                      <div className="relative z-10 flex flex-col items-center leading-none">
                        <AlertTriangle className="h-3.5 w-3.5 text-[#FECACA]" />
                        <span className="mt-1 text-[10px] font-semibold tracking-wide text-[#FEE2E2]">
                          Alarm
                        </span>
                      </div>
                    ) : (
                      <div className="relative z-10 flex flex-col items-center leading-none">
                        <span className="font-mono text-xs font-semibold tabular-nums">
                          {formatChompCoord(row, col)}
                        </span>
                        {isHint && (
                          <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold text-[#091812]">
                            <Sparkles className="h-2.5 w-2.5" />
                            Best
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
