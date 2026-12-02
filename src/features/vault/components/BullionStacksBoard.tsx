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
            <span className="font-medium text-[#F5F1E6]">
              {STACK_LABELS[hovered.pileIndex]}
            </span>
            <span aria-hidden="true" className="text-[#E5C17B]/50">
              ·
            </span>
            <span className="font-mono text-[#E5C17B] tabular-nums">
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
              className="flex flex-col items-center rounded-xl border border-[#E5C17B]/16 bg-[#08241A]/65 px-3 py-4"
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
                        className={`relative flex h-7 w-full max-w-[116px] items-center justify-between rounded-md border px-2.5 text-xs font-mono font-semibold transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFBEB] ${
                          disabled ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          isPreviewSelected
                            ? 'border-[#FFFBEB] bg-gradient-to-r from-[#F5D689] via-[#E5B852] to-[#C28E28] text-[#1A1205] -translate-y-1 shadow-md'
                            : isHintCut
                            ? 'border-[#FFFBEB]/90 bg-gradient-to-r from-[#E6C066] via-[#D4A843] to-[#B08022] text-[#140E03] ring-1 ring-[#FFFBEB]/70'
                            : 'border-[#E5C17B]/50 bg-gradient-to-r from-[#174836] via-[#1C5742] to-[#133D2D] text-[#F2DFAA] hover:border-[#E5C17B]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 rounded-full border ${
                            isPreviewSelected || isHintCut
                              ? 'border-[#1A1205]/40 bg-[#FFFBEB]/50'
                              : 'border-[#E5C17B]/60 bg-[#D4A843]/40'
                          }`}
                        />
                        <span className="tabular-nums text-[11px]">
                          {isHintCutBoundary ? `Cut ${hintMove.removeCount}` : 'Chip'}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 rounded-full border ${
                            isPreviewSelected || isHintCut
                              ? 'border-[#1A1205]/40 bg-[#FFFBEB]/50'
                              : 'border-[#E5C17B]/60 bg-[#D4A843]/40'
                          }`}
                        />
                      </button>
                    );
                  })
                )}
              </div>

              {/* Stack Footer: Name + Count + Binary XOR readout */}
              <div className="mt-4 w-full border-t border-[#E5C17B]/14 pt-3 text-center">
                <div className="text-xs font-semibold text-[#F5F1E6]">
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
