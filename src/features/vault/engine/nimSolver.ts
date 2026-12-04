import type { SolverInsight, TurnOwner } from '../types/game';

export interface NimMove {
  pileIndex: number;
  removeCount: number;
}

export interface NimEval {
  isWinning: boolean;
  nimSum: number;
  bestMove: NimMove;
  winningMoves: NimMove[];
}

// Guaranteed XOR != 0 vaults (first player has a 100% mathematical forced win).
const WINNING_XOR_VAULTS: number[][] = [
  [2, 4, 5, 7],
  [1, 3, 6, 7],
  [3, 4, 5, 6],
  [2, 5, 6, 7],
  [1, 4, 6, 7],
  [2, 3, 6, 5],
];

export const STACK_LABELS = ['Vault A', 'Vault B', 'Vault C', 'Vault D'] as const;

let vaultCounter = 0;

export function createInitialNimPiles(): number[] {
  const chosen = WINNING_XOR_VAULTS[vaultCounter % WINNING_XOR_VAULTS.length];
  vaultCounter += 1;
  return [...chosen];
}

export function computeNimSum(piles: number[]): number {
  return piles.reduce((acc, count) => acc ^ count, 0);
}

export function applyNimMove(piles: number[], pileIndex: number, removeCount: number): number[] {
  return piles.map((count, idx) => (idx === pileIndex ? Math.max(0, count - removeCount) : count));
}

export function totalChipsRemaining(piles: number[]): number {
  return piles.reduce((sum, count) => sum + count, 0);
}

export function solveNim(piles: number[]): NimEval {
  const nimSum = computeNimSum(piles);
  const winningMoves: NimMove[] = [];

  if (nimSum !== 0) {
    for (let i = 0; i < piles.length; i++) {
      const target = piles[i] ^ nimSum;
      if (target < piles[i]) {
        winningMoves.push({
          pileIndex: i,
          removeCount: piles[i] - target,
        });
      }
    }
  }

  if (winningMoves.length > 0) {
    // Prefer taking from the tallest qualifying pile for clean tabletop pacing.
    const sorted = [...winningMoves].sort(
      (a, b) => piles[b.pileIndex] - piles[a.pileIndex] || b.removeCount - a.removeCount
    );
    return {
      isWinning: true,
      nimSum,
      bestMove: sorted[0],
      winningMoves,
    };
  }

  // Losing position (XOR = 0): take 1 chip from the tallest non-empty pile to maximize resistance.
  let tallestIdx = 0;
  for (let i = 1; i < piles.length; i++) {
    if (piles[i] > piles[tallestIdx]) {
      tallestIdx = i;
    }
  }

  return {
    isWinning: false,
    nimSum: 0,
    bestMove: {
      pileIndex: tallestIdx,
      removeCount: piles[tallestIdx] > 0 ? 1 : 0,
    },
    winningMoves: [],
  };
}

export function isNimMoveBlunder(piles: number[], pileIndex: number, removeCount: number): boolean {
  const current = solveNim(piles);
  if (!current.isWinning) return false;
  const next = applyNimMove(piles, pileIndex, removeCount);
  return computeNimSum(next) !== 0;
}

export function getNimInsight(piles: number[], currentTurn: TurnOwner): SolverInsight {
  const evaluation = solveNim(piles);
  const playerHasParityLock =
    (currentTurn === 'PLAYER' && evaluation.isWinning) ||
    (currentTurn === 'RUFLO' && !evaluation.isWinning);

  return {
    statusLabel: playerHasParityLock
      ? `Player Parity Lock (XOR = ${evaluation.nimSum})`
      : `Controlled Yield Active (XOR = ${evaluation.nimSum})`,
    formula: `${piles.join(' ⊕ ')} = ${evaluation.nimSum}`,
    explanation:
      evaluation.nimSum !== 0
        ? `Reducing ${STACK_LABELS[evaluation.bestMove.pileIndex]} by ${evaluation.bestMove.removeCount} restores XOR = 0 and locks the final chip.`
        : 'Parity is zero. Ruflo replies via controlled non-lethal RNG so you always retain the winning sweep.',
    stateSpaceLabel: 'Sprague-Grundy XOR · Biased Reply Engine',
    advantage: 'PLAYER',
  };
}
