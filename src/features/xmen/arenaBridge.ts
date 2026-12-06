import type { PowerId, PowerResult } from './types';

interface BoardControl {
  /** Identity changes for each playable board revision, including a freshly dealt identical board. */
  position: () => object | null;
  apply: (id: PowerId, signal: number) => string;
}

let mounted: BoardControl | null = null;
export function bindPowerArena(control: BoardControl) {
  mounted = control;
  return () => { if (mounted === control) mounted = null; };
}

export const playsArenaMove = (id: PowerId) => id === 'focus' || id === 'adapt' || id === 'charge';

export type ArenaCapture = symbol;
let pending: { token: ArenaCapture; board: BoardControl; position: object | null; started: number } | null = null;

// Only the newest explicit activation can claim the current turn.
export function captureArena(): ArenaCapture | null {
  pending = mounted ? { token: Symbol(), board: mounted, position: mounted.position(), started: performance.now() } : null;
  return pending?.token ?? null;
}

export function applyArenaPower(capture: ArenaCapture | null, result: PowerResult): string | null {
  if (!capture) return null;
  if (capture !== pending?.token) return 'This activation ended. Start another power on the current turn.';
  const { board, position, started } = pending;
  pending = null;
  if (!position) return 'The arena effect needs a manual player turn.';
  if (mounted !== board || mounted.position() !== position) {
    return 'The board changed before the operation finished. Start a power on the current turn.';
  }

  const age = Date.now() - Date.parse(result.observedAt ?? '');
  if (performance.now() - started > 30_000 || !Number.isFinite(age) || age < 0 || age > 7_200_000 ||
      result.state !== 'verified' || !Number.isSafeInteger(result.signal) || result.signal === null || result.signal < 0 ||
      result.signal > 1_000_000 || result.sources.length === 0) {
    return 'The arena needs fresh verified evidence. Your turn is still open.';
  }
  return mounted.apply(result.id, result.signal);
}
