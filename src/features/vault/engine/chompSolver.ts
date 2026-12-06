import type { SolverInsight, TurnOwner } from '../types/game';

export const CHOMP_ROWS = 5;
export const CHOMP_COLS = 7;
export const CHOMP_ALARM_ROW = CHOMP_ROWS - 1;
export const CHOMP_ALARM_COL = 0;

export interface ChompMove {
  row: number;
  col: number;
}

export interface ChompEval {
  isWinning: boolean;
  bestMove: ChompMove;
  movesToEnd: number;
  winningMoves: ChompMove[];
}

const memo = new Map<string, ChompEval>();

export function createInitialChompBoard(): number[] {
  return Array.from({ length: CHOMP_ROWS }, () => CHOMP_COLS);
}

export function applyChompMove(heights: number[], row: number, col: number): number[] {
  return heights.map((h, r) => (r <= row ? Math.min(h, col) : h));
}

export function countBarsRemaining(heights: number[]): number {
  return heights.reduce((sum, h) => sum + h, 0);
}

export function countBarsSwept(heights: number[], row: number, col: number): number {
  let swept = 0;
  for (let r = 0; r <= row; r++) {
    if (heights[r] > col) {
      swept += heights[r] - col;
    }
  }
  return swept;
}

export function formatChompCoord(row: number, col: number): string {
  const rowLabel = String.fromCharCode(65 + row); // A..E
  return `${rowLabel}${col + 1}`;
}

export function solveChomp(heights: number[]): ChompEval {
  const key = heights.join(',');
  const cached = memo.get(key);
  if (cached) return cached;

  const totalBars = countBarsRemaining(heights);
  // Only the bottom-left Vault Alarm remains: current mover is forced to trigger it and loses.
  if (totalBars <= 1) {
    const terminal: ChompEval = {
      isWinning: false,
      bestMove: { row: CHOMP_ALARM_ROW, col: CHOMP_ALARM_COL },
      movesToEnd: 1,
      winningMoves: [],
    };
    memo.set(key, terminal);
    return terminal;
  }

  const winningMoves: Array<{ move: ChompMove; movesToEnd: number; swept: number }> = [];
  let bestStallMove: ChompMove = { row: 0, col: Math.max(0, heights[0] - 1) };
  let maxStallDepth = -1;
  let minStallSwept = Infinity;

  for (let r = 0; r < CHOMP_ROWS; r++) {
    for (let c = 0; c < heights[r]; c++) {
      if (r === CHOMP_ALARM_ROW && c === CHOMP_ALARM_COL) continue;

      const next = applyChompMove(heights, r, c);
      const swept = totalBars - countBarsRemaining(next);
      const childEval = solveChomp(next);

      if (!childEval.isWinning) {
        winningMoves.push({
          move: { row: r, col: c },
          movesToEnd: childEval.movesToEnd + 1,
          swept,
        });
      } else {
        const depth = childEval.movesToEnd + 1;
        if (depth > maxStallDepth || (depth === maxStallDepth && swept < minStallSwept)) {
          maxStallDepth = depth;
          minStallSwept = swept;
          bestStallMove = { row: r, col: c };
        }
      }
    }
  }

  let result: ChompEval;
  if (winningMoves.length > 0) {
    // Choose the cleanest forced win: fewest turns to end, preferring crisp decisive cuts.
    winningMoves.sort((a, b) => a.movesToEnd - b.movesToEnd || b.swept - a.swept);
    result = {
      isWinning: true,
      bestMove: winningMoves[0].move,
      movesToEnd: winningMoves[0].movesToEnd,
      winningMoves: winningMoves.map((w) => w.move),
    };
  } else {
    result = {
      isWinning: false,
      bestMove: bestStallMove,
      movesToEnd: Math.max(2, maxStallDepth),
      winningMoves: [],
    };
  }

  memo.set(key, result);
  return result;
}

// Pre-warm the full 792-state tablebase once at module load (<2ms).
solveChomp(createInitialChompBoard());

export function getChompStateCount(): number {
  return memo.size;
}

export function isChompMoveBlunder(heights: number[], row: number, col: number): boolean {
  if (row === CHOMP_ALARM_ROW && col === CHOMP_ALARM_COL) {
    return countBarsRemaining(heights) > 1;
  }
  const current = solveChomp(heights);
  if (!current.isWinning) return false;
  const next = applyChompMove(heights, row, col);
  return solveChomp(next).isWinning;
}

export function getChompInsight(heights: number[], currentTurn: TurnOwner): SolverInsight {
  const evaluation = solveChomp(heights);
  const remaining = countBarsRemaining(heights);
  const playerHasNaturalWin =
    (currentTurn === 'PLAYER' && evaluation.isWinning) ||
    (currentTurn === 'RUFLO' && !evaluation.isWinning);

  const statusLabel = playerHasNaturalWin
    ? `Player Winning Lock (${evaluation.movesToEnd} plies)`
    : 'Controlled RNG Recovery Active (100% Win)';

  return {
    statusLabel,
    formula: `Rows [${heights.join(' · ')}] · ${remaining} bars left`,
    explanation: playerHasNaturalWin
      ? `${Math.max(1, evaluation.winningMoves.length)} exact winning cut${
          evaluation.winningMoves.length === 1 ? '' : 's'
        } preserve your forced victory.`
      : 'Ruflo reply RNG is biased to reopen a winning staircase, and Alarm Override prevents defeat.',
    stateSpaceLabel: `${getChompStateCount()} / 792 exact states solved`,
    advantage: 'PLAYER',
  };
}
