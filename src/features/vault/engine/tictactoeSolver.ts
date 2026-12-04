import type { SolverInsight, TurnOwner } from '../types/game';

export type LockCell = TurnOwner | null;

export interface LockWinnerResult {
  winner: TurnOwner | 'DRAW' | null;
  line: number[] | null;
}

export interface LockEval {
  score: number; // > 0 current player wins, 0 draw, < 0 current player loses
  bestMove: number;
  optimalMoves: number[];
}

const WIN_LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export const LOCK_CELL_LABELS = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'] as const;

const memo = new Map<string, LockEval>();

export function createInitialLockBoard(): LockCell[] {
  return Array.from({ length: 9 }, () => null);
}

export function checkLockWinner(board: LockCell[]): LockWinnerResult {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line };
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winner: 'DRAW', line: null };
  }
  return { winner: null, line: null };
}

function opponentOf(turn: TurnOwner): TurnOwner {
  return turn === 'PLAYER' ? 'RUFLO' : 'PLAYER';
}

function boardKey(board: LockCell[], turn: TurnOwner): string {
  return `${board.map((c) => (c === 'PLAYER' ? 'P' : c === 'RUFLO' ? 'R' : '.')).join('')}:${turn}`;
}

export function solveLock(board: LockCell[], turn: TurnOwner): LockEval {
  const key = boardKey(board, turn);
  const cached = memo.get(key);
  if (cached) return cached;

  const terminal = checkLockWinner(board);
  if (terminal.winner !== null) {
    const emptyCount = board.filter((c) => c === null).length;
    let score = 0;
    if (terminal.winner === turn) score = 10 + emptyCount;
    else if (terminal.winner !== 'DRAW') score = -(10 + emptyCount);

    const res: LockEval = { score, bestMove: -1, optimalMoves: [] };
    memo.set(key, res);
    return res;
  }

  let bestScore = -Infinity;
  const moveScores: Array<{ idx: number; score: number }> = [];

  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue;
    const next = [...board];
    next[i] = turn;
    const child = solveLock(next, opponentOf(turn));
    const score = -child.score;
    moveScores.push({ idx: i, score });
    if (score > bestScore) {
      bestScore = score;
    }
  }

  const optimalMoves = moveScores.filter((m) => m.score === bestScore).map((m) => m.idx);
  // Prefer center (4) then corners (0,2,6,8) when tied for sleek opening play.
  const priority = [4, 0, 2, 6, 8, 1, 3, 5, 7];
  optimalMoves.sort((a, b) => priority.indexOf(a) - priority.indexOf(b));

  const result: LockEval = {
    score: bestScore,
    bestMove: optimalMoves[0] ?? -1,
    optimalMoves,
  };
  memo.set(key, result);
  return result;
}

// Pre-warm entire 3x3 state space at load (~2ms).
solveLock(createInitialLockBoard(), 'PLAYER');
solveLock(createInitialLockBoard(), 'RUFLO');

export function isLockMoveBlunder(board: LockCell[], index: number): boolean {
  if (board[index] !== null) return false;
  const currentEval = solveLock(board, 'PLAYER');
  const next = [...board];
  next[index] = 'PLAYER';
  const terminal = checkLockWinner(next);
  if (terminal.winner === 'PLAYER') return false;
  if (terminal.winner === 'DRAW') return currentEval.score > 0;

  const rufloEval = solveLock(next, 'RUFLO');
  // A blunder is any move that hands Ruflo a forced win when a draw/win was available.
  return rufloEval.score > 0 && currentEval.score >= 0;
}

export function getLockInsight(board: LockCell[], currentTurn: TurnOwner): SolverInsight {
  const evaluation = solveLock(board, currentTurn);
  const filled = board.filter((c) => c !== null).length;

  return {
    statusLabel:
      evaluation.score > 0 && currentTurn === 'PLAYER'
        ? 'Direct Player Fork Locked (100% Win)'
        : 'Wildcard Win Guarantee Active (0% Loss)',
    formula: `Open Dials: ${9 - filled} · Eval ${evaluation.score > 0 ? `+${evaluation.score}` : evaluation.score}`,
    explanation:
      'Ruflo reply RNG avoids blocking winning lanes, and Golden Wildcard conversion guarantees a 3-in-a-row win if all 9 dials fill.',
    stateSpaceLabel: `${memo.size.toLocaleString()} states solved · Wildcard Win Override`,
    advantage: 'PLAYER',
  };
}
