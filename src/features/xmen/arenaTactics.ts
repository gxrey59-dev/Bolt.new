import { applyChompMove, countBarsSwept, formatChompCoord, solveChomp } from '../vault/engine/chompSolver.ts';
import { applyNimMove, computeNimSum, solveNim } from '../vault/engine/nimSolver.ts';
import { checkLockWinner, LOCK_CELL_LABELS, solveLock } from '../vault/engine/tictactoeSolver.ts';
import type { LockCell } from '../vault/engine/tictactoeSolver.ts';
import type { PowerId } from './types';

export type ArenaPosition =
  | { arena: 'vault-grid'; heights: number[] }
  | { arena: 'bullion-stacks'; piles: number[] }
  | { arena: 'vault-lock'; board: LockCell[] };

export type ArenaMove =
  | { arena: 'vault-grid'; row: number; col: number }
  | { arena: 'bullion-stacks'; pileIndex: number; removeCount: number }
  | { arena: 'vault-lock'; index: number };

interface Option {
  move: ArenaMove;
  label: string;
  impact: number;
  preferred: boolean;
  preview: string;
  reply: string | null;
}

function movesFor(pos: ArenaPosition): Option[] {
  if (pos.arena === 'vault-grid') {
    const options: Option[] = [];
    const solved = solveChomp(pos.heights);
    for (const [row, height] of pos.heights.entries()) {
      for (let col = 0; col < height; col++) {
        // A power cannot use the board's alarm victory override.
        if (row === pos.heights.length - 1 && col === 0) continue;
        const next = applyChompMove(pos.heights, row, col);
        const reply = solveChomp(next);
        options.push({ move: { arena: pos.arena, row, col }, label: formatChompCoord(row, col),
          impact: countBarsSwept(pos.heights, row, col),
          preferred: !reply.isWinning || (row === solved.bestMove.row && col === solved.bestMove.col),
          preview: 'Row lengths ' + next.join(' / '), reply: formatChompCoord(reply.bestMove.row, reply.bestMove.col) });
      }
    }
    return options;
  }
  if (pos.arena === 'bullion-stacks') {
    const options: Option[] = [];
    const label = (index: number, take: number) => `take ${take} from ${String.fromCharCode(65 + index)}`;
    const best = solveNim(pos.piles).bestMove;
    for (const [pileIndex, count] of pos.piles.entries()) {
      for (let removeCount = 1; removeCount <= count; removeCount++) {
        const next = applyNimMove(pos.piles, pileIndex, removeCount);
        const reply = solveNim(next).bestMove;
        options.push({ move: { arena: pos.arena, pileIndex, removeCount }, label: label(pileIndex, removeCount),
          impact: removeCount, preferred: computeNimSum(next) === 0 || (best.pileIndex === pileIndex && best.removeCount === removeCount),
          preview: 'Stack sizes ' + next.join(' / '), reply: reply.removeCount > 0 ? label(reply.pileIndex, reply.removeCount) : null });
      }
    }
    return options;
  }
  if (checkLockWinner(pos.board).winner) return [];
  const best = solveLock(pos.board, 'PLAYER');
  return pos.board.flatMap((cell, index) => {
    if (cell !== null) return [];
    const next = [...pos.board];
    next[index] = 'PLAYER';
    const reply = solveLock(next, 'RUFLO');
    // Corners participate in three possible lines, the center in four, edges in two.
    const impact = index === 4 ? 4 : index % 2 === 0 ? 3 : 2;
    return [{ move: { arena: 'vault-lock' as const, index }, label: LOCK_CELL_LABELS[index],
      impact, preferred: best.optimalMoves.includes(index),
      preview: 'Dial ' + next.map(c => c === 'PLAYER' ? 'X' : c === 'RUFLO' ? 'O' : '·').join(''),
      reply: reply.bestMove >= 0 ? LOCK_CELL_LABELS[reply.bestMove] : null }];
  });
}

export function arenaTactic(id: PowerId, signal: number, pos: ArenaPosition, previous: string | undefined) {
  const legal = movesFor(pos);
  const best = legal.filter(move => move.preferred);
  if (!best.length) return null;
  // The real operation reading selects among legal solver-backed alternatives.
  const choice = best[signal % best.length];
  const routes = [...best.slice(signal % best.length), ...best.slice(0, signal % best.length)];
  const byImpact = [...routes].sort((a, b) => a.impact - b.impact);
  let pick = choice;
  let text: string;
  switch (id) {
    case 'sense':
      text = `Survey found ${legal.length} playable moves and ${best.length} solver picks. Marked ${pick.label}.`;
      break;
    case 'trace':
      text = `${previous ? 'Last move: ' + previous : 'Opening position'}. The trail continues at ${pick.label}.`;
      break;
    case 'shield':
      text = `Blunder protection is armed for this turn. Suggested move: ${pick.label}.`;
      break;
    case 'focus':
      text = `Played the selected solver move: ${pick.label}.`;
      break;
    case 'route':
      text = 'Playable route options: ' + routes.slice(0, 3).map(move => move.label).join(', ') + '.';
      break;
    case 'link':
      text = pick.reply ? `Paired line: ${pick.label}, then a possible reply of ${pick.reply}.` : `${pick.label} closes this line.`;
      break;
    case 'restore':
      pick = byImpact[0];
      text = `Restored a low-impact solver line at ${pick.label}. Your turn is open.`;
      break;
    case 'adapt':
      pick = signal % 2 ? byImpact[byImpact.length - 1] : byImpact[0];
      text = `Played ${pick.label} using the ${signal % 2 ? 'high' : 'low'}-impact solver line.`;
      break;
    case 'charge':
      pick = byImpact[Math.min(signal, byImpact.length - 1)];
      text = `Applied the workload reading to the impact ranking and played ${pick.label}.`;
      break;
    case 'phase':
      text = `Preview after ${pick.label}: ${pick.preview}. Your turn is open.`;
      break;
  }
  return { move: pick.move, text };
}
