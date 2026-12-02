import { useState } from 'react';
import { Crown } from 'lucide-react';
import { LOCK_CELL_LABELS, LockCell } from '../engine/tictactoeSolver';

const MEDALLION_IMAGE = '/src/assets/images/ruflo_emblem_medallion_1796213360542.jpg';

interface VaultLockBoardProps {
  board: LockCell[];
  winningLine: number[] | null;
  disabled: boolean;
  hintIndex: number | null;
  onSelectCell: (index: number) => void;
}

export function VaultLockBoard({
  board,
  winningLine,
  disabled,
  hintIndex,
  onSelectCell,
}: VaultLockBoardProps) {
  const [medallionError, setMedallionError] = useState(false);

  return (
    <div className="flex flex-col items-center">
      <div className="mb-5 flex min-h-6 items-center justify-center gap-4 text-sm text-[#B8C7BE]">
        <span>Your Seal: Gold Crown</span>
        <span aria-hidden="true" className="text-[#E5C17B]/40">
          ·
        </span>
        <span>Sentinel Seal: Vault Medallion</span>
      </div>

      <div className="grid w-full max-w-[360px] grid-cols-3 gap-3.5">
        {board.map((cell, index) => {
          const isWinningCell = winningLine !== null && winningLine.includes(index);
          const isHint = cell === null && hintIndex === index;
          const isClickable = !disabled && cell === null;

          return (
            <button
              key={index}
              type="button"
              disabled={!isClickable}
              onClick={() => onSelectCell(index)}
              aria-label={`Vault chamber ${LOCK_CELL_LABELS[index]}${
                cell === 'PLAYER' ? ', sealed by You' : cell === 'RUFLO' ? ', sealed by Sentinel' : ', open'
              }`}
              className={`relative flex aspect-square flex-col items-center justify-center rounded-xl border transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFFBEB] ${
                isClickable ? 'cursor-pointer' : 'cursor-default'
              } ${
                isWinningCell
                  ? 'border-[#FFFBEB] bg-[#1A4A36] ring-2 ring-[#D4A843] shadow-lg'
                  : isHint
                  ? 'border-[#D4A843] bg-[#133B2C] ring-2 ring-[#D4A843]/60'
                  : cell === null
                  ? 'border-[#E5C17B]/20 bg-[#08241A]/75 hover:border-[#D4A843]/60 hover:bg-[#0D3325]'
                  : 'border-[#E5C17B]/25 bg-[#0A291E]/90'
              }`}
            >
              <span className="absolute left-2.5 top-2 font-mono text-[11px] text-[#8CA89A] tabular-nums">
                {LOCK_CELL_LABELS[index]}
              </span>

              {cell === 'PLAYER' && (
                <div className="flex h-15 w-15 items-center justify-center rounded-full border-2 border-[#FFFBEB]/60 bg-gradient-to-br from-[#F3D17A] via-[#D4A843] to-[#996D18] text-[#161004] shadow-md">
                  <Crown className="h-7 w-7 stroke-[2.2]" />
                </div>
              )}

              {cell === 'RUFLO' && (
                <div className="h-15 w-15 overflow-hidden rounded-full border-2 border-[#E5C17B]/70 bg-[#0B2D20] shadow-md">
                  {!medallionError ? (
                    <img
                      src={MEDALLION_IMAGE}
                      alt="Sentinel Engine seal"
                      referrerPolicy="no-referrer"
                      onError={() => setMedallionError(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center font-display text-xl font-bold text-[#E5C17B]">
                      R
                    </div>
                  )}
                </div>
              )}

              {cell === null && isHint && (
                <span className="mt-2 font-mono text-xs font-semibold text-[#E5C17B]">
                  Optimal
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
