import { useState } from 'react';
import { NimMove, STACK_LABELS } from '../engine/nimSolver';

interface BullionStacksBoardProps {
  piles: number[];
  disabled: boolean;
  hintMove: NimMove | null;
  onTakeChips: (pileIndex: number, removeCount: number) => void;
}

const MAX_STACK_DISPLAY = 8;

export function BullionStacksBoard({
  piles,
  disabled,
  hintMove,
  onTakeChips,
}: BullionStacksBoardProps) {
  const [hovered, setHovered] = useState<{ pileIndex: number; removeCount: number } | null>(null);

  return (
    <div className="flex flex-col items-center">
      {/* Quiet Inline Selection Readout */}
      <div className="mb-5 flex min-h-6 items-center justify-center gap-3 text-sm text-[#DCE7DF]">
        {hovered && !disabled ? (
          <>
            <span className="font-medium text-[#EDF2EE]">
              {STACK_LABELS[hovered.pileIndex]}
            </span>
            <span aria-hidden="true" className="text-[#B6FF3B]/50">
              ·
            </span>
            <span className="font-mono text-[#B6FF3B] tabular-nums">
              Claim {hovered.removeCount} {hovered.removeCount === 1 ? 'chip' : 'chips'}
            </span>
          </>
        ) : (
          <span className="text-[#B8C7BE]">
            Hover any chip in a stack to cut that chip and all chips stacked above it.
          </span>
        )}
      </div>

      {/* 4 Bullion Columns */}
      <div
        className="grid w-full max-w-[640px] grid-cols-2 gap-5 sm:grid-cols-4"
        onMouseLeave={() => setHovered(null)}
      >
        {piles.map((count, pileIndex) => {
          const isHintPile = hintMove !== null && hintMove.pileIndex === pileIndex && hintMove.removeCount > 0;
          const hintThreshold = isHintPile ? count - hintMove.removeCount : -1;

          return (
            <div
              key={pileIndex}
              className="flex flex-col items-center rounded-xl border border-[#B6FF3B]/16 bg-[#08241A]/65 px-3 py-4"
            >
              {/* Chip Stack Area (bottom-aligned) */}
              <div
                className="flex w-full flex-col-reverse items-center justify-start gap-1.5"
                style={{ minHeight: `${MAX_STACK_DISPLAY * 34}px` }}
              >
                {count === 0 ? (
                  <div className="my-auto text-xs font-medium text-[#7A9889]">Vault Empty</div>
                ) : (
                  Array.from({ length: count }, (_, chipIdx) => {
                    // chipIdx 0 is bottom chip; top chip is count - 1.
                    const removeCount = count - chipIdx;
                    const isPreviewSelected =
                      !disabled &&
                      hovered !== null &&
                      hovered.pileIndex === pileIndex &&
                      chipIdx >= count - hovered.removeCount;

                    const isHintCut = isHintPile && chipIdx >= hintThreshold;
                    const isHintCutBoundary = isHintPile && chipIdx === hintThreshold;

                    return (
                      <button
                        key={chipIdx}
                        type="button"
                        disabled={disabled}
                        onMouseEnter={() => setHovered({ pileIndex, removeCount })}
                        onFocus={() => setHovered({ pileIndex, removeCount })}
                        onClick={() => {
                          setHovered(null);
                          onTakeChips(pileIndex, removeCount);
                        }}
                        aria-label={`${STACK_LABELS[pileIndex]}: claim ${removeCount} ${
                          removeCount === 1 ? 'chip' : 'chips'
                        }`}
                        className={`relative flex h-7 w-full max-w-[116px] items-center justify-between rounded-md border px-2.5 text-xs font-mono font-semibold transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F7F2] ${
                          disabled ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          isPreviewSelected
                            ? 'border-[#F2F7F2] bg-gradient-to-r from-[#D9F99D] via-[#E5B852] to-[#C28E28] text-[#0A1403] -translate-y-1 shadow-md'
                            : isHintCut
                            ? 'border-[#F2F7F2]/90 bg-gradient-to-r from-[#E6C066] via-[#84CC16] to-[#B08022] text-[#140E03] ring-1 ring-[#F2F7F2]/70'
                            : 'border-[#B6FF3B]/50 bg-gradient-to-r from-[#174836] via-[#1C5742] to-[#133D2D] text-[#F2DFAA] hover:border-[#B6FF3B]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 rounded-full border ${
                            isPreviewSelected || isHintCut
                              ? 'border-[#0A1403]/40 bg-[#F2F7F2]/50'
                              : 'border-[#B6FF3B]/60 bg-[#84CC16]/40'
                          }`}
                        />
                        <span className="tabular-nums text-[11px]">
                          {isHintCutBoundary ? `Cut ${hintMove.removeCount}` : 'Chip'}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 rounded-full border ${
                            isPreviewSelected || isHintCut
                              ? 'border-[#0A1403]/40 bg-[#F2F7F2]/50'
                              : 'border-[#B6FF3B]/60 bg-[#84CC16]/40'
                          }`}
                        />
                      </button>
                    );
                  })
                )}
              </div>

              {/* Stack Footer: Name + Count + Binary XOR readout */}
              <div className="mt-4 w-full border-t border-[#B6FF3B]/14 pt-3 text-center">
                <div className="text-xs font-semibold text-[#EDF2EE]">
                  {STACK_LABELS[pileIndex]}
                </div>
                <div className="mt-0.5 flex items-center justify-center gap-2 font-mono text-xs text-[#A7BDB1] tabular-nums">
                  <span>{count} left</span>
                  <span aria-hidden="true">·</span>
                  <span>{count.toString(2).padStart(3, '0')}₂</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
