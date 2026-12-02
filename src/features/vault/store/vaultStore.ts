import { useSyncExternalStore } from 'react';
import { ChompMove, createInitialChompBoard } from '../engine/chompSolver';
import {
  generateFavoredNimVault,
  rollFavoredMultiplier,
} from '../engine/controlledRng';
import { LockCell, createInitialLockBoard } from '../engine/tictactoeSolver';
import {
  ArenaId,
  GameState,
  INITIAL_VAULT_STATS,
  MoveRecord,
  RoundSummaryData,
  TurnOwner,
  VaultStats,
  WinEngineMode,
} from '../types/game';
type SwarmPhase = 'Phase 1 ($0 Stack)' | 'Phase 2 ($100 Reinvestment)' | 'Phase 3 ($500+ Scale)';

export type AutoCashView = 'game' | 'command' | 'roster' | 'pipeline' | 'healing' | 'treasury';
export type TerminalModeId = 'vault-game' | 'swarm' | 'crypto-earn';

export interface ArenaSessionBase {
  turn: TurnOwner;
  tablePot: number;
  multiplier: number;
  lastRawRoll: number;
  lastBiasedRoll: number;
  history: MoveRecord[];
  overridesUsed: number;
  completed: boolean;
}

export interface VaultGridSession extends ArenaSessionBase {
  heights: number[];
  lastMove: ChompMove | null;
}

export interface BullionStacksSession extends ArenaSessionBase {
  piles: number[];
}

export interface VaultLockSession extends ArenaSessionBase {
  board: LockCell[];
  winningLine: number[] | null;
}

export interface PersistedSwarmWorkspace {
  activeView: AutoCashView;
  arenaOpen: boolean;
  swarmPhase: SwarmPhase;
  missionInput: string;
  terminalMode: TerminalModeId;
  cyclesCompleted: number;
  selectedNicheIdx: number;
  selectedTierSlug: string;
}

export interface PersistedVaultState {
  schemaVersion: number;
  saveSequence: number;
  lastSavedAt: string;
  gameState: GameState;
  activeArena: ArenaId;
  winMode: WinEngineMode;
  rngSeed: number;
  showHint: boolean;
  soundMuted: boolean;
  stats: VaultStats;
  roundSummary: RoundSummaryData | null;
  workspace: PersistedSwarmWorkspace;
  sessions: {
    'vault-grid': VaultGridSession;
    'bullion-stacks': BullionStacksSession;
    'vault-lock': VaultLockSession;
  };
}

const SCHEMA_VERSION = 3;
const LS_PRIMARY_KEY = 'autocash_ruflo_persistent_vault_v3';
const LS_BACKUP_KEY = 'autocash_ruflo_persistent_vault_backup_v3';
const LEGACY_KEYS = ['autocash_ruflo_persistent_vault_v2', 'autocash_ruflo_vault_stats_v1'];
const IDB_NAME = 'autocash_ruflo_vault_db';
const IDB_STORE = 'vault_snapshots';
const IDB_RECORD_KEY = 'latest_snapshot_v3';

const DEFAULT_WORKSPACE: PersistedSwarmWorkspace = {
  activeView: 'game',
  arenaOpen: false,
  swarmPhase: 'Phase 1 ($0 Stack)',
  missionInput:
    'Compound multi-chain DeFi yields, capture perpetual funding-rate carry, and stack BTC/ETH/SOL/USDC',
  terminalMode: 'vault-game',
  cyclesCompleted: 0,
  selectedNicheIdx: 0,
  selectedTierSlug: '19-rapid-audit',
};

function createFreshGridSession(seed: number): { session: VaultGridSession; nextSeed: number } {
  const roll = rollFavoredMultiplier(seed);
  return {
    nextSeed: roll.nextSeed,
    session: {
      heights: createInitialChompBoard(),
      lastMove: null,
      turn: 'PLAYER',
      tablePot: 0,
      multiplier: roll.multiplier,
      lastRawRoll: roll.rawUnit,
      lastBiasedRoll: roll.biasedUnit,
      history: [],
      overridesUsed: 0,
      completed: false,
    },
  };
}

function createFreshNimSession(seed: number): { session: BullionStacksSession; nextSeed: number } {
  const vault = generateFavoredNimVault(seed);
  const roll = rollFavoredMultiplier(vault.nextSeed);
  return {
    nextSeed: roll.nextSeed,
    session: {
      piles: vault.piles,
      turn: 'PLAYER',
      tablePot: 0,
      multiplier: roll.multiplier,
      lastRawRoll: roll.rawUnit,
      lastBiasedRoll: roll.biasedUnit,
      history: [],
      overridesUsed: 0,
      completed: false,
    },
  };
}

function createFreshLockSession(seed: number): { session: VaultLockSession; nextSeed: number } {
  const roll = rollFavoredMultiplier(seed);
  return {
    nextSeed: roll.nextSeed,
    session: {
      board: createInitialLockBoard(),
      winningLine: null,
      turn: 'PLAYER',
      tablePot: 0,
      multiplier: roll.multiplier,
      lastRawRoll: roll.rawUnit,
      lastBiasedRoll: roll.biasedUnit,
      history: [],
      overridesUsed: 0,
      completed: false,
    },
  };
}

function buildDefaultState(): PersistedVaultState {
  const initialSeed = 0x9e3779b9;
  const grid = createFreshGridSession(initialSeed);
  const nim = createFreshNimSession(grid.nextSeed);
  const lock = createFreshLockSession(nim.nextSeed);

  let migratedStats: VaultStats = { ...INITIAL_VAULT_STATS };
  if (typeof window !== 'undefined') {
    for (const legacyKey of LEGACY_KEYS) {
      try {
        const legacyRaw = window.localStorage.getItem(legacyKey);
        if (!legacyRaw) continue;
        const parsed = JSON.parse(legacyRaw) as { stats?: Partial<VaultStats> } & Partial<VaultStats>;
        const src = parsed.stats ?? parsed;
        migratedStats = enforceMonotonicStats(
          {
            ...INITIAL_VAULT_STATS,
            bankroll: Number(src.bankroll) || INITIAL_VAULT_STATS.bankroll,
            playerWins: Number(src.playerWins) || 0,
            playerCashouts: Number(src.playerCashouts) || 0,
            playerLosses: 0,
            currentStreak: Number(src.currentStreak) || 0,
            bestStreak: Number(src.bestStreak) || 0,
            overridesTriggered: Number(src.overridesTriggered) || 0,
            blundersIntercepted: Number(src.blundersIntercepted) || 0,
            sessionsRestored: Number(src.sessionsRestored) || 0,
          },
          migratedStats
        );
      } catch {
        // Ignore malformed legacy state
      }
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    saveSequence: 1,
    lastSavedAt: new Date().toISOString(),
    gameState: 'PLAYING',
    activeArena: 'vault-grid',
    winMode: 'guaranteed-win',
    rngSeed: lock.nextSeed,
    showHint: false,
    soundMuted: false,
    stats: migratedStats,
    roundSummary: null,
    workspace: { ...DEFAULT_WORKSPACE },
    sessions: {
      'vault-grid': grid.session,
      'bullion-stacks': nim.session,
      'vault-lock': lock.session,
    },
  };
}

/**
 * Monotonic anti-reset guard: ensures player progress, bankroll, wins, cycles, and winning streak
 * can NEVER regress or be wiped across snapshots, merges, or restarts.
 */
function enforceMonotonicStats(candidate: VaultStats, floor: VaultStats): VaultStats {
  const nextStreak = Math.max(candidate.currentStreak, floor.currentStreak);
  return {
    bankroll: Math.max(INITIAL_VAULT_STATS.bankroll, candidate.bankroll, floor.bankroll),
    playerWins: Math.max(candidate.playerWins, floor.playerWins),
    playerCashouts: Math.max(candidate.playerCashouts, floor.playerCashouts),
    playerLosses: 0,
    currentStreak: nextStreak,
    bestStreak: Math.max(candidate.bestStreak, floor.bestStreak, nextStreak),
    overridesTriggered: Math.max(candidate.overridesTriggered, floor.overridesTriggered),
    blundersIntercepted: Math.max(candidate.blundersIntercepted, floor.blundersIntercepted),
    sessionsRestored: Math.max(candidate.sessionsRestored, floor.sessionsRestored),
  };
}

function isValidSnapshot(data: unknown): data is PersistedVaultState {
  if (!data || typeof data !== 'object') return false;
  const s = data as Partial<PersistedVaultState>;
  return (
    s.schemaVersion === SCHEMA_VERSION &&
    typeof s.saveSequence === 'number' &&
    typeof s.rngSeed === 'number' &&
    Boolean(s.stats) &&
    Boolean(s.workspace) &&
    Boolean(s.sessions?.['vault-grid']) &&
    Boolean(s.sessions?.['bullion-stacks']) &&
    Boolean(s.sessions?.['vault-lock'])
  );
}

function readFromLocalStorage(): PersistedVaultState | null {
  if (typeof window === 'undefined') return null;
  for (const key of [LS_PRIMARY_KEY, LS_BACKUP_KEY]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (isValidSnapshot(parsed)) return parsed;
    } catch {
      // Fall through to backup mirror
    }
  }
  return null;
}

function writeToLocalStorage(snapshot: PersistedVaultState): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(snapshot);
    window.localStorage.setItem(LS_PRIMARY_KEY, serialized);
    window.localStorage.setItem(LS_BACKUP_KEY, serialized);
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

function openVaultIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDb(snapshot: PersistedVaultState): Promise<void> {
  const db = await openVaultIdb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(snapshot, IDB_RECORD_KEY);
  } catch {
    // Best-effort secondary mirror
  }
}

async function readFromIndexedDb(): Promise<PersistedVaultState | null> {
  const db = await openVaultIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_RECORD_KEY);
      req.onsuccess = () => {
        resolve(isValidSnapshot(req.result) ? req.result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

class ResilientVaultStore {
  private state: PersistedVaultState;
  private listeners = new Set<() => void>();

  constructor() {
    const restored = readFromLocalStorage();
    if (restored) {
      const hasOngoingProgress =
        restored.stats.currentStreak > 0 ||
        restored.stats.playerWins > 0 ||
        restored.workspace.cyclesCompleted > 0 ||
        restored.sessions[restored.activeArena].history.length > 0;

      this.state = {
        ...restored,
        workspace: { ...DEFAULT_WORKSPACE, ...restored.workspace },
        stats: {
          ...restored.stats,
          playerLosses: 0,
          sessionsRestored: restored.stats.sessionsRestored + (hasOngoingProgress ? 1 : 0),
        },
      };
      writeToLocalStorage(this.state);
    } else {
      this.state = buildDefaultState();
      writeToLocalStorage(this.state);
    }

    // Hydrate from redundant IndexedDB mirror if localStorage was cleared or behind
    void readFromIndexedDb().then((idbSnapshot) => {
      if (!idbSnapshot) {
        void writeToIndexedDb(this.state);
        return;
      }

      const idbHasMoreProgress =
        idbSnapshot.saveSequence > this.state.saveSequence ||
        idbSnapshot.stats.bankroll > this.state.stats.bankroll ||
        idbSnapshot.stats.currentStreak > this.state.stats.currentStreak;

      if (idbHasMoreProgress) {
        this.state = {
          ...idbSnapshot,
          workspace: {
            ...DEFAULT_WORKSPACE,
            ...idbSnapshot.workspace,
            cyclesCompleted: Math.max(
              idbSnapshot.workspace.cyclesCompleted,
              this.state.workspace.cyclesCompleted
            ),
          },
          stats: enforceMonotonicStats(idbSnapshot.stats, this.state.stats),
          saveSequence: Math.max(idbSnapshot.saveSequence, this.state.saveSequence) + 1,
          lastSavedAt: new Date().toISOString(),
        };
        writeToLocalStorage(this.state);
        this.emit();
      } else {
        void writeToIndexedDb(this.state);
      }
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key !== LS_PRIMARY_KEY || !event.newValue) return;
        try {
          const incoming: unknown = JSON.parse(event.newValue);
          if (!isValidSnapshot(incoming)) return;
          if (incoming.saveSequence > this.state.saveSequence) {
            this.state = {
              ...incoming,
              workspace: {
                ...DEFAULT_WORKSPACE,
                ...incoming.workspace,
                cyclesCompleted: Math.max(
                  incoming.workspace.cyclesCompleted,
                  this.state.workspace.cyclesCompleted
                ),
              },
              stats: enforceMonotonicStats(incoming.stats, this.state.stats),
            };
            this.emit();
          }
        } catch {
          // Ignore invalid cross-tab payload
        }
      });
    }
  }

  public getSnapshot = (): PersistedVaultState => this.state;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }

  public update(updater: (prev: PersistedVaultState) => PersistedVaultState): void {
    const prev = this.state;
    const rawNext = updater(prev);
    const protectedStats = enforceMonotonicStats(rawNext.stats, prev.stats);

    const next: PersistedVaultState = {
      ...rawNext,
      schemaVersion: SCHEMA_VERSION,
      saveSequence: prev.saveSequence + 1,
      lastSavedAt: new Date().toISOString(),
      workspace: {
        ...rawNext.workspace,
        cyclesCompleted: Math.max(rawNext.workspace.cyclesCompleted, prev.workspace.cyclesCompleted),
      },
      stats: protectedStats,
    };

    this.state = next;
    writeToLocalStorage(next);
    void writeToIndexedDb(next);
    this.emit();
  }

  public patchWorkspace(patch: Partial<PersistedSwarmWorkspace>): void {
    this.update((prev) => ({
      ...prev,
      workspace: {
        ...prev.workspace,
        ...patch,
      },
    }));
  }

  public dealNextRound(targetArena: ArenaId, targetMode?: WinEngineMode): void {
    this.update((prev) => {
      const nextMode = targetMode ?? prev.winMode;
      let nextSeed = prev.rngSeed;
      const nextSessions = { ...prev.sessions };

      if (targetArena === 'vault-grid') {
        const fresh = createFreshGridSession(nextSeed);
        nextSeed = fresh.nextSeed;
        nextSessions['vault-grid'] = fresh.session;
      } else if (targetArena === 'bullion-stacks') {
        const fresh = createFreshNimSession(nextSeed);
        nextSeed = fresh.nextSeed;
        nextSessions['bullion-stacks'] = fresh.session;
      } else {
        const fresh = createFreshLockSession(nextSeed);
        nextSeed = fresh.nextSeed;
        nextSessions['vault-lock'] = fresh.session;
      }

      return {
        ...prev,
        gameState: 'PLAYING',
        activeArena: targetArena,
        winMode: nextMode,
        rngSeed: nextSeed,
        roundSummary: null,
        showHint: false,
        sessions: nextSessions,
      };
    });
  }

  public openArenaPreservingProgress(targetArena: ArenaId): void {
    const targetSession = this.state.sessions[targetArena];
    if (targetSession.completed) {
      this.dealNextRound(targetArena);
      return;
    }

    this.update((prev) => ({
      ...prev,
      gameState: 'PLAYING',
      activeArena: targetArena,
      roundSummary: null,
      showHint: false,
    }));
  }
}

export const vaultStore = new ResilientVaultStore();

export function useVaultStore(): PersistedVaultState {
  return useSyncExternalStore(vaultStore.subscribe, vaultStore.getSnapshot, vaultStore.getSnapshot);
}
