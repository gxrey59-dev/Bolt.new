import { vaultStore } from '@/features/vault/store/vaultStore';
import {
  GOD_BADGE_KEY,
  GOD_GAME_FLAG_KEY,
  GOD_LEADERBOARD_KEY,
  GOD_WATERMARK,
  certificationPass,
  recordGodWin,
  type GodLeaderboardEntry,
} from './overseer';

export interface GodGameControls {
  enabled: boolean;
  /** 0.25–2: multiplies the AI reply delay. */
  timeScale: number;
  aiFrozen: boolean;
  /** God Mode++: AI plays solver-optimal replies, stricter, zero tolerance. */
  plus: boolean;
  debug: boolean;
  certification: boolean;
  onRoundWin?: (info: { arena: string; moves: number; mode: string }) => void;
}

export const DEFAULT_GOD_CONTROLS: GodGameControls = {
  enabled: false,
  timeScale: 1,
  aiFrozen: false,
  plus: false,
  debug: false,
  certification: false,
};

export function loadGodBoard(): GodLeaderboardEntry[] {
  try {
    return JSON.parse(localStorage.getItem(GOD_LEADERBOARD_KEY) ?? '[]') as GodLeaderboardEntry[];
  } catch {
    return [];
  }
}

export function saveGodBoard(board: GodLeaderboardEntry[]): void {
  try {
    localStorage.setItem(GOD_LEADERBOARD_KEY, JSON.stringify(board));
  } catch {
    /* storage unavailable */
  }
}

export function loadGodBadge(): string | null {
  try {
    return localStorage.getItem(GOD_BADGE_KEY);
  } catch {
    return null;
  }
}

export function saveGodBadge(at: string): void {
  try {
    localStorage.setItem(GOD_BADGE_KEY, at);
  } catch {
    /* storage unavailable */
  }
}

export function saveGodFlag(enabled: boolean): void {
  try {
    localStorage.setItem(GOD_GAME_FLAG_KEY, enabled ? '1' : '0');
  } catch {
    /* storage unavailable */
  }
}

export function loadGodFlag(): boolean {
  try {
    return localStorage.getItem(GOD_GAME_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * GOD GAME panel for /#play — client-side only, non-redeemable.
 * Every win lands on a SEPARATE god leaderboard, watermarked
 * "GOD MODE — NON-REDEEMABLE". No cash, no ledger, no Stripe, no USDC.
 *
 * Exit rule: complete a no-assist certification run under normal rules
 * (guided-mastery, no hints, no auto-play, no god assists). Pass = a
 * badge only, no cash.
 *
 * Controlled component: PlayVault owns the state and passes the same
 * controls object to both this panel and the game, so they cannot drift.
 */
export function GodGamePanel({
  operator,
  controls,
  onChange,
  board,
  badge,
  message,
  onMessage,
}: {
  operator: boolean;
  controls: GodGameControls;
  onChange: (next: GodGameControls) => void;
  board: GodLeaderboardEntry[];
  badge: string | null;
  message: string;
  onMessage: (next: string) => void;
}) {
  if (!operator) return null;

  function startCertification() {
    vaultStore.update((prev) => ({ ...prev, winMode: 'guided-mastery', showHint: false }));
    onChange({
      ...controls, enabled: false, certification: true, aiFrozen: false, plus: false, debug: false, timeScale: 1,
    });
    onMessage(
      'Certification run started: guided-mastery, no hints, no auto-play, no god assists. Win one round to earn the badge.',
    );
  }

  function spawnBoss() {
    const arenas = ['vault-grid', 'bullion-stacks', 'vault-lock'] as const;
    const arena = arenas[Math.floor(Math.random() * arenas.length)];
    vaultStore.dealNextRound(arena, 'guaranteed-win');
    onChange({ ...controls, enabled: true, plus: true });
    onMessage(`Boss spawned on ${arena} — God Mode++: AI plays solver-optimal replies.`);
  }

  const button =
    'rounded border border-amber-300/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-300/10 disabled:opacity-50';
  return (
    <section
      aria-label="God Game"
      className="rounded-xl border border-amber-300/50 bg-zinc-900 p-5 text-sm text-zinc-200"
    >
      <p className="text-xs font-bold uppercase tracking-widest text-amber-300">{GOD_WATERMARK}</p>
      <h2 className="mt-1 text-lg font-bold">God Game — Strategy Table</h2>
      <p className="mt-1 text-zinc-300">
        Client-side god mode only. Wins here are practice wins on a separate
        leaderboard. They are not redeemable for cash, ledger credit, or any
        payout.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          onClick={() => onChange({ ...controls, enabled: !controls.enabled, certification: false })}
        >
          {controls.enabled ? 'God mode: ON — turn off' : 'God mode: OFF — turn on'}
        </button>
        <button type="button" className={button} disabled={!controls.enabled} onClick={spawnBoss}>
          Spawn boss (God Mode++)
        </button>
        <button
          type="button"
          className={button}
          disabled={!controls.enabled}
          onClick={() => onChange({ ...controls, aiFrozen: !controls.aiFrozen })}
        >
          {controls.aiFrozen ? 'AI frozen — unfreeze' : 'Freeze AI'}
        </button>
        <button
          type="button"
          className={button}
          disabled={!controls.enabled}
          onClick={() => onChange({ ...controls, debug: !controls.debug })}
        >
          {controls.debug ? 'Hide debug overlay' : 'Show debug overlay'}
        </button>
        <button type="button" className={button} onClick={startCertification}>
          Start certification run
        </button>
      </div>
      {controls.enabled && (
        <label className="mt-3 block max-w-xs">
          Time control: {controls.timeScale.toFixed(2)}x
          <input
            type="range"
            min={0.25}
            max={2}
            step={0.25}
            value={controls.timeScale}
            onChange={(event) =>
              onChange({ ...controls, timeScale: Number(event.target.value) })
            }
            className="w-full"
          />
        </label>
      )}
      {controls.certification && (
        <p className="mt-2 font-semibold text-emerald-300" role="status">
          Certification run in progress — normal rules, no assists.
        </p>
      )}
      {badge && (
        <p className="mt-2" role="status">
          Certification badge earned {new Date(badge).toLocaleDateString()} — badge only, no cash.
        </p>
      )}
      {message && (
        <p className="mt-2" role="status">
          {message}
        </p>
      )}
      <h3 className="mt-4 font-semibold text-amber-200">GOD leaderboard — separate, non-redeemable</h3>
      {board.length === 0 ? (
        <p className="mt-1 text-zinc-400">No god wins yet.</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {board.slice(-10).reverse().map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              {entry.arena} · {entry.moves} moves · {entry.mode} ·{' '}
              {new Date(entry.at).toLocaleString()} · {GOD_WATERMARK}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Shared win handler: certification pass = badge only; god win = leaderboard. */
export function handleGodRoundWin(
  info: { arena: string; moves: number; mode: string },
  controls: GodGameControls,
  deps: {
    onBoardChange: (next: GodLeaderboardEntry[]) => void;
    board: GodLeaderboardEntry[];
    onBadgeChange: (next: string | null) => void;
    onChange: (next: GodGameControls) => void;
    onMessage: (next: string) => void;
  },
): void {
  if (controls.certification) {
    if (certificationPass({ started: true, assistsUsed: false, passed: false })) {
      const stamp = new Date().toISOString();
      saveGodBadge(stamp);
      deps.onBadgeChange(stamp);
      deps.onChange({ ...controls, enabled: false, certification: false });
      deps.onMessage('Certification run passed. Badge only — no cash. God Game is now off.');
    }
    return;
  }
  if (!controls.enabled) return;
  const next = recordGodWin(deps.board, {
    arena: info.arena,
    moves: info.moves,
    mode: controls.plus ? 'god-plus' : info.mode,
    at: new Date().toISOString(),
  });
  saveGodBoard(next);
  deps.onBoardChange(next);
}
