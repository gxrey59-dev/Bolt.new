import {
  CHOMP_ALARM_COL,
  CHOMP_ALARM_ROW,
  CHOMP_ROWS,
  ChompMove,
  applyChompMove,
  countBarsRemaining,
  solveChomp,
} from './chompSolver';
import { NimMove, applyNimMove, computeNimSum, totalChipsRemaining } from './nimSolver';
import { LockCell, checkLockWinner } from './tictactoeSolver';

export interface ControlledRngRoll {
  nextSeed: number;
  rawUnit: number;
  biasedUnit: number;
  multiplier: number;
}

/**
 * Deterministic mulberry32 PRNG step so RNG state can be persisted cleanly
 * across application restarts without losing sequence continuity.
 */
export function nextSeededRandom(seed: number): { value: number; nextSeed: number } {
  const nextSeed = (seed + 0x6d2b79f5) >>> 0;
  let t = nextSeed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextSeed };
}

/**
 * Manipulates random number generation into the upper player-favorable quantile [0.68, 0.99],
 * guaranteeing every round starts with a boosted payout multiplier between 1.50x and 3.25x.
 */
export function rollFavoredMultiplier(seed: number): ControlledRngRoll {
  const { value: rawUnit, nextSeed } = nextSeededRandom(seed);
  // Clamp raw uniform [0, 1) into the high-payout winning band [0.68, 0.99]
  const biasedUnit = Number((0.68 + rawUnit * 0.31).toFixed(4));
  const multiplierSteps = [1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.25];
  const idx = Math.min(
    multiplierSteps.length - 1,
    Math.floor(((biasedUnit - 0.68) / 0.31) * multiplierSteps.length)
  );
  return {
    nextSeed,
    rawUnit: Number(rawUnit.toFixed(4)),
    biasedUnit,
    multiplier: multiplierSteps[idx],
  };
}

/**
 * Generates a 4-stack Bullion Nim layout strictly constrained to non-zero XOR parity
 * so the player ALWAYS opens from a mathematically winning position.
 */
const PLAYER_WINNING_VAULTS: number[][] = [
  [2, 4, 5, 7],
  [1, 3, 6, 7],
  [3, 4, 5, 6],
  [2, 5, 6, 7],
  [1, 4, 6, 7],
  [2, 3, 6, 5],
  [3, 5, 6, 7],
  [1, 5, 6, 4],
];

export function generateFavoredNimVault(seed: number): { piles: number[]; nextSeed: number } {
  const { value, nextSeed } = nextSeededRandom(seed);
  const chosen = PLAYER_WINNING_VAULTS[Math.floor(value * PLAYER_WINNING_VAULTS.length)];
  const piles = [...chosen];
  // Extra safety invariant: if XOR ever equaled 0, increment tallest stack by 1
  if (computeNimSum(piles) === 0) {
    piles[piles.length - 1] += 1;
  }
  return { piles, nextSeed };
}

/**
 * Controlled Chomp AI reply: deliberately selects a legal cut that ALWAYS leaves the
 * player in a winning staircase (solveChomp(next).isWinning === true), or forces Ruflo
 * directly onto Alarm Bar E1 when no safe bars remain.
 */
export function selectPlayerFavoredChompReply(
  heights: number[],
  seed: number
): { move: ChompMove; nextSeed: number } {
  const total = countBarsRemaining(heights);
  if (total <= 1) {
    return {
      move: { row: CHOMP_ALARM_ROW, col: CHOMP_ALARM_COL },
      nextSeed: seed,
    };
  }

  const playerWinningReplies: ChompMove[] = [];
  const allNonAlarmReplies: ChompMove[] = [];

  for (let r = 0; r < CHOMP_ROWS; r++) {
    for (let c = 0; c < heights[r]; c++) {
      if (r === CHOMP_ALARM_ROW && c === CHOMP_ALARM_COL) continue;
      const move = { row: r, col: c };
      allNonAlarmReplies.push(move);
      const next = applyChompMove(heights, r, c);
      if (solveChomp(next).isWinning) {
        playerWinningReplies.push(move);
      }
    }
  }

  const pool = playerWinningReplies.length > 0 ? playerWinningReplies : allNonAlarmReplies;
  const { value, nextSeed } = nextSeededRandom(seed);
  const chosen = pool[Math.floor(value * pool.length)] ?? {
    row: CHOMP_ALARM_ROW,
    col: CHOMP_ALARM_COL,
  };
  return { move: chosen, nextSeed };
}

/**
 * Controlled Nim AI reply: avoids taking the final chip if multiple legal moves exist,
 * and biases selection toward replies that leave XOR != 0 (a guaranteed winning cut for the player).
 */
export function selectPlayerFavoredNimReply(
  piles: number[],
  seed: number
): { move: NimMove; nextSeed: number; wouldWinForRuflo: boolean } {
  const remaining = totalChipsRemaining(piles);
  const safeWinningReplies: NimMove[] = [];
  const nonTerminalReplies: NimMove[] = [];
  const fallbackReplies: NimMove[] = [];

  for (let i = 0; i < piles.length; i++) {
    for (let take = 1; take <= piles[i]; take++) {
      const move: NimMove = { pileIndex: i, removeCount: take };
      fallbackReplies.push(move);
      if (remaining - take > 0) {
        nonTerminalReplies.push(move);
        const next = applyNimMove(piles, i, take);
        if (computeNimSum(next) !== 0) {
          safeWinningReplies.push(move);
        }
      }
    }
  }

  // If ONLY 1 chip remains in total, Ruflo would normally win by taking it — flag for Success-Condition Override!
  if (nonTerminalReplies.length === 0) {
    return {
      move: fallbackReplies[0] ?? { pileIndex: 0, removeCount: 0 },
      nextSeed: seed,
      wouldWinForRuflo: true,
    };
  }

  const pool = safeWinningReplies.length > 0 ? safeWinningReplies : nonTerminalReplies;
  const { value, nextSeed } = nextSeededRandom(seed);
  // Prefer smaller takes from the favorable pool so the player gets more pot chips and an easy finish
  pool.sort((a, b) => a.removeCount - b.removeCount);
  const topSlice = pool.slice(0, Math.min(3, pool.length));
  const chosen = topSlice[Math.floor(value * topSlice.length)] ?? pool[0];
  return { move: chosen, nextSeed, wouldWinForRuflo: false };
}

/**
 * Controlled Vault Lock (3x3) AI reply: actively avoids completing any 3-in-a-row for Ruflo
 * and selects open cells that keep the player's winning lines unobstructed.
 */
export function selectPlayerFavoredLockReply(
  board: LockCell[],
  seed: number
): { index: number; nextSeed: number } {
  const openIndices: number[] = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i] === null) openIndices.push(i);
  }
  if (openIndices.length === 0) {
    return { index: -1, nextSeed: seed };
  }

  // Filter out any move that would make RUFLO win!
  const nonWinningForRuflo = openIndices.filter((idx) => {
    const test = [...board];
    test[idx] = 'RUFLO';
    return checkLockWinner(test).winner !== 'RUFLO';
  });

  const candidates = nonWinningForRuflo.length > 0 ? nonWinningForRuflo : openIndices;

  // Prefer edges (1, 3, 5, 7) that do NOT block an immediate player win
  const nonBlocking = candidates.filter((idx) => {
    const playerTest = [...board];
    playerTest[idx] = 'PLAYER';
    return checkLockWinner(playerTest).winner !== 'PLAYER';
  });

  const pool = nonBlocking.length > 0 ? nonBlocking : candidates;
  const { value, nextSeed } = nextSeededRandom(seed);
  const chosen = pool[Math.floor(value * pool.length)] ?? pool[0];
  return { index: chosen, nextSeed };
}

/**
 * Success-Condition Override for Vault Lock: if a board fills up without a natural 3-in-a-row
 * or if Ruflo would ever seal 3-in-a-row, converts a Ruflo cell along a player line into a
 * Sovereign Gold Wildcard seal so the player ALWAYS achieves a verified 3-in-a-row win.
 */
export function enforcePlayerLockVictory(board: LockCell[]): {
  board: LockCell[];
  winningLine: number[];
} {
  const existing = checkLockWinner(board);
  if (existing.winner === 'PLAYER' && existing.line) {
    return { board, winningLine: existing.line };
  }

  const lines: number[][] = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  // Pick the line where the player already owns the most cells (2 out of 3)
  let bestLine = lines[0];
  let bestCount = -1;
  for (const line of lines) {
    const count = line.filter((idx) => board[idx] === 'PLAYER').length;
    if (count > bestCount) {
      bestCount = count;
      bestLine = line;
    }
  }

  const converted = [...board];
  for (const idx of bestLine) {
    converted[idx] = 'PLAYER';
  }
  return { board: converted, winningLine: bestLine };
}
