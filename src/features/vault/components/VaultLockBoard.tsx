import { Crown } from 'lucide-react';
import { LOCK_CELL_LABELS, LockCell } from '../engine/tictactoeSolver';

/**
 * Inline SVG stand-in for the vault medallion photo.
 * The live site deploys text-only (no binary assets), so the medallion is
 * drawn as vector art: ridged gold outer ring, dark-green engraved ring,
 * gold sunburst centre — matching the original coin.
 */
function VaultMedallion() {
  const ringTicks = Array.from({ length: 60 }, (_, i) => i * 6);
  const sunburstRays = Array.from({ length: 24 }, (_, i) => i * 15);

  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" role="img" aria-label="Sentinel Engine seal">
      <defs>
        <radialGradient id="vaultGold" cx="50%" cy="38%" r="75%">
          <stop offset="0%" stopColor="#F7DE8B" />
          <stop offset="55%" stopColor="#84CC16" />
          <stop offset="100%" stopColor="#4D7C0F" />
        </radialGradient>
        <radialGradient id="vaultGreen" cx="50%" cy="50%" r="65%">
          <stop offset="0%" stopColor="#14604A" />
          <stop offset="70%" stopColor="#0B3D2E" />
          <stop offset="100%" stopColor="#062A1F" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="49" fill="url(#vaultGold)" />
      {ringTicks.map((angle) => (
        <line
          key={`ridge-${angle}`}
          x1="50"
          y1="3"
          x2="50"
          y2="9"
          stroke="#4D7C0F"
          strokeWidth="1"
          opacity="0.55"
          transform={`rotate(${angle} 50 50)`}
        />
      ))}
      <circle cx="50" cy="50" r="41" fill="none" stroke="#BEF264" strokeWidth="1" opacity="0.7" />
      <circle cx="50" cy="50" r="38" fill="url(#vaultGreen)" />
      {ringTicks.map((angle) => (
        <line
          key={`engrave-${angle}`}
          x1="50"
          y1="14"
          x2="50"
          y2="19"
          stroke="#2E8B6A"
          strokeWidth="1"
          opacity="0.8"
          transform={`rotate(${angle} 50 50)`}
        />
      ))}
      <circle cx="50" cy="50" r="31" fill="none" stroke="#1E6B4F" strokeWidth="1" opacity="0.8" />
      <circle cx="50" cy="50" r="22" fill="url(#vaultGold)" />
      {sunburstRays.map((angle) => (
        <line
          key={`ray-${angle}`}
          x1="50"
          y1="30"
          x2="50"
          y2="48"
          stroke="#4D7C0F"
          strokeWidth="0.8"
          opacity="0.45"
          transform={`rotate(${angle} 50 50)`}
        />
      ))}
      <circle cx="50" cy="50" r="22" fill="none" stroke="#F7DE8B" strokeWidth="1" opacity="0.8" />
      <circle cx="50" cy="50" r="4" fill="#C79A2E" stroke="#BEF264" strokeWidth="0.8" />
    </svg>
  );
}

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
  return (
    <div className="flex flex-col items-center">
      <div className="mb-5 flex min-h-6 items-center justify-center gap-4 text-sm text-[#B8C7BE]">
        <span>Your Seal: Gold Crown</span>
        <span aria-hidden="true" className="text-[#B6FF3B]/40">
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
              className={`relative flex aspect-square flex-col items-center justify-center rounded-xl border transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F7F2] ${
                isClickable ? 'cursor-pointer' : 'cursor-default'
              } ${
                isWinningCell
                  ? 'border-[#F2F7F2] bg-[#1A4A36] ring-2 ring-[#84CC16] shadow-lg'
                  : isHint
                  ? 'border-[#84CC16] bg-[#133B2C] ring-2 ring-[#84CC16]/60'
                  : cell === null
                  ? 'border-[#B6FF3B]/20 bg-[#08241A]/75 hover:border-[#84CC16]/60 hover:bg-[#0D3325]'
                  : 'border-[#B6FF3B]/25 bg-[#0A291E]/90'
              }`}
            >
              <span className="absolute left-2.5 top-2 font-mono text-[11px] text-[#8CA89A] tabular-nums">
                {LOCK_CELL_LABELS[index]}
              </span>

              {cell === 'PLAYER' && (
                <div className="flex h-15 w-15 items-center justify-center rounded-full border-2 border-[#F2F7F2]/60 bg-gradient-to-br from-[#BEF264] via-[#84CC16] to-[#996D18] text-[#161004] shadow-md">
                  <Crown className="h-7 w-7 stroke-[2.2]" />
                </div>
              )}

              {cell === 'RUFLO' && (
                <div className="h-15 w-15 overflow-hidden rounded-full border-2 border-[#B6FF3B]/70 bg-[#0B2D20] shadow-md">
                  <VaultMedallion />
                </div>
              )}

              {cell === null && isHint && (
                <span className="mt-2 font-mono text-xs font-semibold text-[#B6FF3B]">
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
