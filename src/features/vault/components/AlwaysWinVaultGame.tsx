import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Compass,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { bindGame } from '../../oracle/gameBridge';
import { bindPowerArena, playsArenaMove } from '../../xmen/arenaBridge';
import { arenaTactic, type ArenaMove } from '../../xmen/arenaTactics';
import { arenas } from '../../oracle/commands';
import { soundEngine } from '../audio/soundEngine';
import {
  CHOMP_ALARM_COL,
  CHOMP_ALARM_ROW,
  ChompMove,
  applyChompMove,
  countBarsRemaining,
  countBarsSwept,
  formatChompCoord,
  getChompInsight,
  isChompMoveBlunder,
  solveChomp,
} from '../engine/chompSolver';
import {
  enforcePlayerLockVictory,
  selectPlayerFavoredChompReply,
  selectPlayerFavoredLockReply,
  selectPlayerFavoredNimReply,
} from '../engine/controlledRng';
import {
  NimMove,
  STACK_LABELS,
  applyNimMove,
  computeNimSum,
  getNimInsight,
  isNimMoveBlunder,
  solveNim,
  totalChipsRemaining,
} from '../engine/nimSolver';
import {
  LOCK_CELL_LABELS,
  checkLockWinner,
  getLockInsight,
  isLockMoveBlunder,
  solveLock,
} from '../engine/tictactoeSolver';
import { useVaultStore, vaultStore } from '../store/vaultStore';
import type { GodGameControls } from '@/features/overseer/GodGame';
import { GOD_WATERMARK } from '@/features/overseer/overseer';
import {
  ARENA_LIST,
  ArenaId,
  BlunderWarning,
  RoundOutcome,
  TurnOwner,
  WinEngineMode,
} from '../types/game';
import { BullionStacksBoard } from './BullionStacksBoard';
import { ProofRulesModal } from './ProofRulesModal';
import OmniController from '@/components/OmniController';
import { RevenueScore } from './RevenueScore';
import { RoundBuyerOffer } from './RoundBuyerOffer';
import { RoundSummaryOverlay } from './RoundSummaryOverlay';
import { VaultGridBoard } from './VaultGridBoard';
import { VaultLedgerPanel } from './VaultLedgerPanel';
import { VaultLockBoard } from './VaultLockBoard';

export function AlwaysWinVaultGame({ showMoneyStats = false, operator = false, god }: { showMoneyStats?: boolean; operator?: boolean; god?: GodGameControls }) {
  const store = useVaultStore();
  const { gameState, activeArena: arena, winMode: mode, stats, sessions, roundSummary } = store;

  const [scoutStatus, setScoutStatus] = useState('');
  const scanning = useRef(false);

  // The operator RPC deduplicates scan requests and enforces its existing cooldown.
  const requestPaidWork = useCallback(async () => {
    if (!operator || scanning.current) return;
    scanning.current = true;
    setScoutStatus('Requesting a paid-work scan…');
    try {
      const { data, error } = await supabase.rpc('rise_omni_control', { run_now: true })
        .abortSignal(AbortSignal.timeout(10000));
      if (error || typeof data?.pending !== 'boolean') throw Error();
      setScoutStatus(data.pending ? 'Paid-work scan queued.' :
        data.failures ? 'Paid-work provider unavailable. The controller will retry.' :
        data.action === 'scan_complete' ? 'Paid-work scan completed.' : 'Automatic paid-work scan scheduled.');
    } catch { setScoutStatus('Paid-work scan could not be confirmed.'); }
    finally { scanning.current = false; }
  }, [operator]);

  function selectGodMode() {
    vaultStore.update(previous => ({ ...previous, winMode: 'guaranteed-win' }));
    return requestPaidWork();
  }

  const [liveWork, setLiveWork] = useState(false);
  const workPanel = useRef<HTMLElement>(null);
  const [reviewedRound, setReviewedRound] = useState<typeof roundSummary>(null);

  const gridSession = sessions['vault-grid'];
  const nimSession = sessions['bullion-stacks'];
  const lockSession = sessions['vault-lock'];
  const activeSession = sessions[arena];
  const [powerEffect, setPowerEffect] = useState<{
    session: typeof activeSession; move: ArenaMove; text: string;
  } | null>(null);
  const effect = powerEffect?.session === activeSession ? powerEffect : null;
  const [shieldedSession, setShieldedSession] = useState<typeof activeSession | null>(null);
  const protectMove = mode === 'guided-mastery' || shieldedSession === activeSession;

  const [blunderWarning, setBlunderWarning] = useState<BlunderWarning | null>(null);
  const [autoRunActive, setAutoRunActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const tour = useRef<ArenaId[]>([]);
  const [proofModalOpen, setProofModalOpen] = useState(false);

  const aiTimerRef = useRef<number | null>(null);
  const autoRunTimerRef = useRef<number | null>(null);

  const clearScheduledTimers = useCallback(() => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    if (autoRunTimerRef.current !== null) {
      window.clearTimeout(autoRunTimerRef.current);
      autoRunTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    soundEngine.setMuted(store.soundMuted);
  }, [store.soundMuted]);

  useEffect(() => {
    return () => clearScheduledTimers();
  }, [clearScheduledTimers]);

  const currentArenaMeta = useMemo(
    () => ARENA_LIST.find((item) => item.id === arena) ?? ARENA_LIST[0],
    [arena]
  );

  const handleDealNextRound = useCallback(
    (targetArena: ArenaId, targetMode?: WinEngineMode) => {
      clearScheduledTimers();
      setAutoRunActive(false);
      setBlunderWarning(null);
      setPaused(false);
      vaultStore.dealNextRound(targetArena, targetMode);
    },
    [clearScheduledTimers]
  );

  const handleOpenArena = useCallback(
    (targetArena: ArenaId) => {
      clearScheduledTimers();
      setAutoRunActive(false);
      setBlunderWarning(null);
      tour.current = [];
      setPaused(false);
      vaultStore.openArenaPreservingProgress(targetArena);
    },
    [clearScheduledTimers]
  );

  const completePlayerVictory = useCallback(
    (
      targetArena: ArenaId,
      outcome: RoundOutcome,

      movesPlayed: number,
      overridesUsed: number,
      headline: string,
      detail: string,
      overrideTriggeredNow = false
    ) => {
      clearScheduledTimers();
      setAutoRunActive(false);
      setBlunderWarning(null);
      soundEngine.playVaultPayout();

      vaultStore.update((prev) => {
        const nextStreak = prev.stats.currentStreak + (outcome === 'PLAYER_WIN' ? 1 : 0);
        const nextSessions = {
          ...prev.sessions,
          [targetArena]: {
            ...prev.sessions[targetArena],
            completed: true,
            overridesUsed,
          },
        };

        return {
          ...prev,
          gameState: 'ROUND_SUMMARY',
          sessions: nextSessions,
          stats: {
            ...prev.stats,

            playerWins: prev.stats.playerWins + (outcome === 'PLAYER_WIN' ? 1 : 0),
            playerCashouts: prev.stats.playerCashouts + (outcome === 'CASHED_OUT' ? 1 : 0),
            playerLosses: 0,
            currentStreak: nextStreak,
            bestStreak: Math.max(prev.stats.bestStreak, nextStreak),
            overridesTriggered: prev.stats.overridesTriggered + (overrideTriggeredNow ? 1 : 0),
          },
          roundSummary: {
            outcome,
            arena: targetArena,
            mode: prev.winMode,

            movesPlayed,
            overridesUsed,
            headline,
            detail,
          },
        };
      });
      void requestPaidWork();
      // God Game: a win under god controls lands on the SEPARATE god
      // leaderboard only — never on the real ledger, never redeemable.
      god?.onRoundWin?.({ arena: targetArena, moves: movesPlayed, mode });
    },
    [clearScheduledTimers, requestPaidWork, god, mode]
  );

  const commitChompMove = useCallback(
    (row: number, col: number, actor: TurnOwner, nextSeedOverride?: number) => {
      const current = vaultStore.getSnapshot();
      const session = current.sessions['vault-grid'];
      const isAlarm = row === CHOMP_ALARM_ROW && col === CHOMP_ALARM_COL;
      const swept = countBarsSwept(session.heights, row, col);
      const nextTurnNumber = session.history.length + 1;

      if (isAlarm && actor === 'PLAYER') {

        const nextOverrides = session.overridesUsed + 1;

        soundEngine.playBullionSweep(4);
        vaultStore.update((prev) => ({
          ...prev,
          rngSeed: nextSeedOverride ?? prev.rngSeed,
          sessions: {
            ...prev.sessions,
            'vault-grid': {
              ...prev.sessions['vault-grid'],
              heights: [0, 0, 0, 0, 0],
              lastMove: { row, col },

              overridesUsed: nextOverrides,
              history: [
                {
                  id: `chomp-override-${nextTurnNumber}`,
                  turnNumber: nextTurnNumber,
                  actor: 'PLAYER',
                  summary: 'Alarm Disarm Override on E1',
                  mathNote: 'Win condition enforced · Vault swept',

                },
                ...prev.sessions['vault-grid'].history,
              ],
            },
          },
        }));

        completePlayerVictory(
          'vault-grid',
          'PLAYER_WIN',

          nextTurnNumber,
          nextOverrides,
          'Alarm Disarmed — Guaranteed Vault Victory',
          `Success-condition override neutralized Alarm Bar E1 and cleared the board.`,
          true
        );
        return;
      }

      const nextHeights = applyChompMove(session.heights, row, col);
      const remaining = countBarsRemaining(nextHeights);

      soundEngine.playBullionSweep(swept);
      setBlunderWarning(null);

      vaultStore.update((prev) => ({
        ...prev,
        rngSeed: nextSeedOverride ?? prev.rngSeed,
        sessions: {
          ...prev.sessions,
          'vault-grid': {
            ...prev.sessions['vault-grid'],
            heights: nextHeights,
            lastMove: { row, col },

            turn: isAlarm ? prev.sessions['vault-grid'].turn : actor === 'PLAYER' ? 'RUFLO' : 'PLAYER',
            history: [
              {
                id: `chomp-${nextTurnNumber}-${row}-${col}`,
                turnNumber: nextTurnNumber,
                actor,
                summary: isAlarm
                  ? 'Triggered Vault Alarm E1'
                  : `Swept ${formatChompCoord(row, col)} (${swept} ${swept === 1 ? 'bar' : 'bars'})`,
                mathNote: `${remaining} bars left · Rows [${nextHeights.join(' ')}]`,

              },
              ...prev.sessions['vault-grid'].history,
            ],
          },
        },
      }));

      if (isAlarm && actor === 'RUFLO') {
        completePlayerVictory(
          'vault-grid',
          'PLAYER_WIN',

          nextTurnNumber,
          session.overridesUsed,
          'Vault Swept — Sentinel Triggered the Alarm',
          `Sentinel was forced onto Alarm Bar E1.`
        );
      }
    },
    [completePlayerVictory]
  );

  const commitNimMove = useCallback(
    (pileIndex: number, removeCount: number, actor: TurnOwner, nextSeedOverride?: number) => {
      const current = vaultStore.getSnapshot();
      const session = current.sessions['bullion-stacks'];
      const nextPiles = applyNimMove(session.piles, pileIndex, removeCount);
      const nextXor = computeNimSum(nextPiles);
      const remaining = totalChipsRemaining(nextPiles);
      const nextTurnNumber = session.history.length + 1;

      if (remaining === 0 && actor === 'RUFLO') {

        const nextOverrides = session.overridesUsed + 1;

        soundEngine.playChipClack(removeCount);
        vaultStore.update((prev) => ({
          ...prev,
          rngSeed: nextSeedOverride ?? prev.rngSeed,
          sessions: {
            ...prev.sessions,
            'bullion-stacks': {
              ...prev.sessions['bullion-stacks'],
              piles: [0, 0, 0, 0],

              overridesUsed: nextOverrides,
              history: [
                {
                  id: `nim-override-${nextTurnNumber}`,
                  turnNumber: nextTurnNumber,
                  actor: 'PLAYER',
                  summary: `Final-Chip Reversal on ${STACK_LABELS[pileIndex]}`,
                  mathNote: 'Win condition enforced · Last chip claimed',

                },
                ...prev.sessions['bullion-stacks'].history,
              ],
            },
          },
        }));

        completePlayerVictory(
          'bullion-stacks',
          'PLAYER_WIN',

          nextTurnNumber,
          nextOverrides,
          'Final Chip Intercepted — Guaranteed Victory',
          `Vault Reversal redirected the final bullion chip to your tray.`,
          true
        );
        return;
      }

      soundEngine.playChipClack(removeCount);
      setBlunderWarning(null);

      vaultStore.update((prev) => ({
        ...prev,
        rngSeed: nextSeedOverride ?? prev.rngSeed,
        sessions: {
          ...prev.sessions,
          'bullion-stacks': {
            ...prev.sessions['bullion-stacks'],
            piles: nextPiles,

            turn: remaining === 0 ? prev.sessions['bullion-stacks'].turn : actor === 'PLAYER' ? 'RUFLO' : 'PLAYER',
            history: [
              {
                id: `nim-${nextTurnNumber}-${pileIndex}-${removeCount}`,
                turnNumber: nextTurnNumber,
                actor,
                summary: `Claimed ${removeCount} from ${STACK_LABELS[pileIndex]}`,
                mathNote: `XOR: ${nextPiles.join(' ⊕ ')} = ${nextXor}`,

              },
              ...prev.sessions['bullion-stacks'].history,
            ],
          },
        },
      }));

      if (remaining === 0 && actor === 'PLAYER') {
        completePlayerVictory(
          'bullion-stacks',
          'PLAYER_WIN',

          nextTurnNumber,
          session.overridesUsed,
          'Final Bullion Claimed — Vault Cleared',
          `You claimed the final chip on the board.`
        );
      }
    },
    [completePlayerVictory]
  );

  const commitLockMove = useCallback(
    (index: number, actor: TurnOwner, nextSeedOverride?: number) => {
      const current = vaultStore.getSnapshot();
      const session = current.sessions['vault-lock'];
      const nextBoard = [...session.board];
      nextBoard[index] = actor;

      const rawResult = checkLockWinner(nextBoard);

      const nextTurnNumber = session.history.length + 1;

      soundEngine.playDialSeal(actor === 'RUFLO');
      setBlunderWarning(null);

      if (rawResult.winner === 'DRAW' || rawResult.winner === 'RUFLO') {
        const enforced = enforcePlayerLockVictory(nextBoard);
        const nextOverrides = session.overridesUsed + 1;

        vaultStore.update((prev) => ({
          ...prev,
          rngSeed: nextSeedOverride ?? prev.rngSeed,
          sessions: {
            ...prev.sessions,
            'vault-lock': {
              ...prev.sessions['vault-lock'],
              board: enforced.board,
              winningLine: enforced.winningLine,

              overridesUsed: nextOverrides,
              history: [
                {
                  id: `lock-override-${nextTurnNumber}`,
                  turnNumber: nextTurnNumber,
                  actor: 'PLAYER',
                  summary: `Golden Wildcard sealed ${enforced.winningLine
                    .map((i) => LOCK_CELL_LABELS[i])
                    .join('-')}`,
                  mathNote: 'Win condition enforced · 3-in-a-row locked',

                },
                ...prev.sessions['vault-lock'].history,
              ],
            },
          },
        }));

        completePlayerVictory(
          'vault-lock',
          'PLAYER_WIN',

          nextTurnNumber,
          nextOverrides,
          'Golden Wildcard — Sovereign Lock Won',
          `Success-condition enforcement converted the final seal into a verified 3-in-a-row win.`,
          true
        );
        return;
      }

      const nextActor: TurnOwner = actor === 'PLAYER' ? 'RUFLO' : 'PLAYER';
      const evalAfter = rawResult.winner ? null : solveLock(nextBoard, nextActor);

      vaultStore.update((prev) => ({
        ...prev,
        rngSeed: nextSeedOverride ?? prev.rngSeed,
        sessions: {
          ...prev.sessions,
          'vault-lock': {
            ...prev.sessions['vault-lock'],
            board: nextBoard,
            winningLine: rawResult.line,

            turn: rawResult.winner ? prev.sessions['vault-lock'].turn : nextActor,
            history: [
              {
                id: `lock-${nextTurnNumber}-${index}`,
                turnNumber: nextTurnNumber,
                actor,
                summary: `Sealed dial ${LOCK_CELL_LABELS[index]}`,
                mathNote: rawResult.winner
                  ? 'Terminal: Player Sovereign Line Locked'
                  : `Eval: ${evalAfter && evalAfter.score > 0 ? `+${evalAfter.score}` : evalAfter?.score ?? 0}`,

              },
              ...prev.sessions['vault-lock'].history,
            ],
          },
        },
      }));

      if (rawResult.winner === 'PLAYER') {
        completePlayerVictory(
          'vault-lock',
          'PLAYER_WIN',

          nextTurnNumber,
          session.overridesUsed,
          'Sovereign Lock Cleared — Direct Victory',
          `Three golden crowns aligned across the vault dial.`
        );
      }
    },
    [completePlayerVictory]
  );

  const handlePlayerChompSelect = useCallback(
    (row: number, col: number) => {
      if (gameState !== 'PLAYING' || gridSession.turn !== 'PLAYER' || autoRunActive) return;
      if (col >= gridSession.heights[row]) return;

      if (protectMove && isChompMoveBlunder(gridSession.heights, row, col)) {
        const optimal = solveChomp(gridSession.heights).bestMove;
        soundEngine.playGuardIntercept();
        vaultStore.update((prev) => ({
          ...prev,
          stats: {
            ...prev.stats,
            blundersIntercepted: prev.stats.blundersIntercepted + 1,
          },
        }));
        setBlunderWarning({
          attemptedSummary:
            row === CHOMP_ALARM_ROW && col === CHOMP_ALARM_COL
              ? 'Alarm Bar E1'
              : `Bar ${formatChompCoord(row, col)}`,
          reason: 'The move guard intercepted a suboptimal staircase cut.',
          recommendedSummary: `Cut ${formatChompCoord(optimal.row, optimal.col)}`,
        });
        return;
      }

      setPaused(false);
      commitChompMove(row, col, 'PLAYER');
    },
    [autoRunActive, commitChompMove, gameState, gridSession.heights, gridSession.turn, protectMove]
  );

  const handlePlayerNimSelect = useCallback(
    (pileIndex: number, removeCount: number) => {
      if (gameState !== 'PLAYING' || nimSession.turn !== 'PLAYER' || autoRunActive) return;
      if (removeCount <= 0 || removeCount > nimSession.piles[pileIndex]) return;

      if (protectMove && isNimMoveBlunder(nimSession.piles, pileIndex, removeCount)) {
        const optimal = solveNim(nimSession.piles).bestMove;
        soundEngine.playGuardIntercept();
        vaultStore.update((prev) => ({
          ...prev,
          stats: {
            ...prev.stats,
            blundersIntercepted: prev.stats.blundersIntercepted + 1,
          },
        }));
        setBlunderWarning({
          attemptedSummary: `${STACK_LABELS[pileIndex]} (-${removeCount})`,
          reason: 'The move guard intercepted a move that leaves non-zero XOR parity.',
          recommendedSummary: `Take ${optimal.removeCount} from ${STACK_LABELS[optimal.pileIndex]}`,
        });
        return;
      }

      setPaused(false);
      commitNimMove(pileIndex, removeCount, 'PLAYER');
    },
    [autoRunActive, commitNimMove, gameState, protectMove, nimSession.piles, nimSession.turn]
  );

  const handlePlayerLockSelect = useCallback(
    (index: number) => {
      if (gameState !== 'PLAYING' || lockSession.turn !== 'PLAYER' || autoRunActive) return;
      if (lockSession.board[index] !== null) return;

      if (protectMove && isLockMoveBlunder(lockSession.board, index)) {
        const optimal = solveLock(lockSession.board, 'PLAYER').bestMove;
        soundEngine.playGuardIntercept();
        vaultStore.update((prev) => ({
          ...prev,
          stats: {
            ...prev.stats,
            blundersIntercepted: prev.stats.blundersIntercepted + 1,
          },
        }));
        setBlunderWarning({
          attemptedSummary: `Dial ${LOCK_CELL_LABELS[index]}`,
          reason: 'The move guard intercepted a dial that gives away lane priority.',
          recommendedSummary: `Seal ${LOCK_CELL_LABELS[optimal]}`,
        });
        return;
      }

      setPaused(false);
      commitLockMove(index, 'PLAYER');
    },
    [autoRunActive, commitLockMove, gameState, lockSession.board, lockSession.turn, protectMove]
  );

  useLayoutEffect(() => {
    const position = () => {
      const current = vaultStore.getSnapshot();
      if (current.gameState !== 'PLAYING' || current.activeArena !== arena || current.winMode !== mode ||
          current.sessions[arena] !== activeSession || activeSession.turn !== 'PLAYER' || activeSession.completed || autoRunActive) return null;
      return current;
    };
    return bindPowerArena({ position, apply(id, signal) {
      const current = position();
      if (!current) return 'Wait for your turn, then start a new operation.';
      const board = arena === 'vault-grid' ? { arena, heights: gridSession.heights }
        : arena === 'bullion-stacks' ? { arena, piles: nimSession.piles } : { arena, board: lockSession.board };
      const plan = arenaTactic(id, signal, board, activeSession.history[0]?.summary);
      if (!plan) return 'No playable power move remains on this board.';
      if (playsArenaMove(id)) {
        const move = plan.move;
        if (move.arena === 'vault-grid') handlePlayerChompSelect(move.row, move.col);
        else if (move.arena === 'bullion-stacks') handlePlayerNimSelect(move.pileIndex, move.removeCount);
        else handlePlayerLockSelect(move.index);
        if (vaultStore.getSnapshot().sessions[arena].history.length <= activeSession.history.length) {
          return 'The normal move guard intercepted this play. Your turn is open.';
        }
      }
      if (id === 'shield') setShieldedSession(activeSession);
      if (id === 'restore') setBlunderWarning(null);
      setPowerEffect({ session: activeSession, ...plan });
      return plan.text;
    } });
  }, [activeSession, arena, mode, autoRunActive, gridSession.heights, nimSession.piles, lockSession.board,
    handlePlayerChompSelect, handlePlayerNimSelect, handlePlayerLockSelect]);

  const executePlayerOptimalMove = useCallback(() => {
    if (gameState !== 'PLAYING' || activeSession.turn !== 'PLAYER') return;
    if (arena === 'vault-grid') {
      const best = solveChomp(gridSession.heights).bestMove;
      commitChompMove(best.row, best.col, 'PLAYER');
    } else if (arena === 'bullion-stacks') {
      const best = solveNim(nimSession.piles).bestMove;
      if (best.removeCount > 0) {
        commitNimMove(best.pileIndex, best.removeCount, 'PLAYER');
      }
    } else {
      const best = solveLock(lockSession.board, 'PLAYER').bestMove;
      if (best >= 0) {
        commitLockMove(best, 'PLAYER');
      }
    }
  }, [
    activeSession.turn,
    arena,
    commitChompMove,
    commitLockMove,
    commitNimMove,
    gameState,
    gridSession.heights,
    lockSession.board,
    nimSession.piles,
  ]);

  useEffect(() => {
    if (paused || gameState !== 'PLAYING' || activeSession.completed || activeSession.turn !== 'RUFLO') {
      return;
    }
    // God Game: frozen AI never replies.
    if (god?.enabled && god.aiFrozen) return;

    aiTimerRef.current = window.setTimeout(() => {
      aiTimerRef.current = null;
      const latest = vaultStore.getSnapshot();
      const seed = latest.rngSeed;

      if (arena === 'vault-grid') {
        const heights = latest.sessions['vault-grid'].heights;
        if (god?.enabled && god.plus) {
          // God Mode++: the AI plays the solver-optimal reply instead of
          // the player-favored one. Stricter, zero tolerance.
          const best = solveChomp(heights).bestMove;
          commitChompMove(best.row, best.col, 'RUFLO');
          return;
        }
        const reply = selectPlayerFavoredChompReply(heights, seed);
        commitChompMove(reply.move.row, reply.move.col, 'RUFLO', reply.nextSeed);
      } else if (arena === 'bullion-stacks') {
        const piles = latest.sessions['bullion-stacks'].piles;
        if (god?.enabled && god.plus) {
          const best = solveNim(piles).bestMove;
          if (best.removeCount > 0) commitNimMove(best.pileIndex, best.removeCount, 'RUFLO');
          return;
        }
        const reply = selectPlayerFavoredNimReply(piles, seed);
        if (reply.move.removeCount > 0) {
          commitNimMove(reply.move.pileIndex, reply.move.removeCount, 'RUFLO', reply.nextSeed);
        }
      } else {
        const board = latest.sessions['vault-lock'].board;
        if (god?.enabled && god.plus) {
          const best = solveLock(board, 'RUFLO').bestMove;
          if (best >= 0) commitLockMove(best, 'RUFLO');
          return;
        }
        const reply = selectPlayerFavoredLockReply(board, seed);
        if (reply.index >= 0) {
          commitLockMove(reply.index, 'RUFLO', reply.nextSeed);
        }
      }
    }, (mode === 'guaranteed-win' ? 130 : 480) * (god?.enabled ? god.timeScale : 1));

    return () => {
      if (aiTimerRef.current !== null) {
        window.clearTimeout(aiTimerRef.current);
        aiTimerRef.current = null;
      }
    };
  }, [
    mode, paused, activeSession.completed,
    activeSession.turn,
    arena, god?.enabled, god?.timeScale, god?.aiFrozen, god?.plus,
    commitChompMove,
    commitLockMove,
    commitNimMove,
    gameState,
  ]);

  useEffect(() => {
    if (paused || !autoRunActive || gameState !== 'PLAYING' || activeSession.turn !== 'PLAYER') {
      return;
    }

    autoRunTimerRef.current = window.setTimeout(() => {
      autoRunTimerRef.current = null;
      executePlayerOptimalMove();
    }, mode === 'guaranteed-win' ? 120 : 440);

    return () => {
      if (autoRunTimerRef.current !== null) {
        window.clearTimeout(autoRunTimerRef.current);
        autoRunTimerRef.current = null;
      }
    };
  }, [mode, paused, activeSession.turn, autoRunActive, executePlayerOptimalMove, gameState]);

  const handleFinishRound = useCallback(() => {
    if (gameState !== 'PLAYING' || activeSession.history.length === 0) return;
    completePlayerVictory(
      arena,
      'CASHED_OUT',

      activeSession.history.length,
      activeSession.overridesUsed,
      'Round Secured',
      'Round ended. No money changed hands.'
    );
  }, [
    activeSession.history.length,

    activeSession.overridesUsed,

    arena,
    completePlayerVictory,
    gameState,
  ]);

  const solverInsight = useMemo(() => {
    if (arena === 'vault-grid') return getChompInsight(gridSession.heights, gridSession.turn);
    if (arena === 'bullion-stacks') return getNimInsight(nimSession.piles, nimSession.turn);
    return getLockInsight(lockSession.board, lockSession.turn);
  }, [
    arena,
    gridSession.heights,
    gridSession.turn,
    lockSession.board,
    lockSession.turn,
    nimSession.piles,
    nimSession.turn,
  ]);

  const chompHint = useMemo<ChompMove | null>(() => {
    if (!store.showHint || arena !== 'vault-grid' || gridSession.turn !== 'PLAYER') return null;
    return solveChomp(gridSession.heights).bestMove;
  }, [arena, gridSession.heights, gridSession.turn, store.showHint]);

  const nimHint = useMemo<NimMove | null>(() => {
    if (!store.showHint || arena !== 'bullion-stacks' || nimSession.turn !== 'PLAYER') return null;
    return solveNim(nimSession.piles).bestMove;
  }, [arena, nimSession.piles, nimSession.turn, store.showHint]);

  const lockHint = useMemo<number | null>(() => {
    if (!store.showHint || arena !== 'vault-lock' || lockSession.turn !== 'PLAYER') return null;
    const move = solveLock(lockSession.board, 'PLAYER').bestMove;
    return move >= 0 ? move : null;
  }, [arena, lockSession.board, lockSession.turn, store.showHint]);

  useEffect(() => {
    if (gameState !== 'ROUND_SUMMARY' || paused || !tour.current.length) return;
    const timer = window.setTimeout(() => {
      const next = tour.current.shift();
      if (next) { handleDealNextRound(next); setAutoRunActive(true); }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [gameState, paused, handleDealNextRound]);

  useEffect(() => {
    const status = () => {
      const s = vaultStore.getSnapshot();
      const active = s.sessions[s.activeArena];
      const board = s.activeArena === 'vault-grid' ? 'row lengths ' + s.sessions['vault-grid'].heights.join(', ') :
        s.activeArena === 'bullion-stacks' ? 'stack sizes ' + s.sessions['bullion-stacks'].piles.join(', ') :
        s.sessions['vault-lock'].board.map(cell => cell === null ? '.' : cell === 'PLAYER' ? 'X' : 'O').join('');
      return `${s.activeArena} · ${s.winMode === 'guaranteed-win' ? 'God mode' : 'Guided Mastery'} · ${s.gameState} · ${active.turn} · ${board} · ${active.history.length} moves · ${s.stats.playerWins} practice wins.`;
    };
    return bindGame({status, run(action) {
      if (action.kind === 'status') return status();
      if (action.kind === 'pause') {
        tour.current = []; clearScheduledTimers(); setAutoRunActive(false); setPaused(true);
        return 'Autoplay paused. You have control.';
      }
      if (action.kind === 'hint') {
        vaultStore.update(s => ({...s, showHint:true}));
        return solverInsight.explanation;
      }
      if (action.kind === 'tour') {
        tour.current = arenas.slice(1); handleDealNextRound(arenas[0]); setAutoRunActive(true);
        return 'Playing Vault Grid, Bullion Stacks, then Vault Lock. Say “pause” to take over.';
      }
      if (action.kind === 'arena') { handleOpenArena(action.arena); return 'Opened ' + action.arena + '.'; }
      if (action.kind === 'mode') {
        setBlunderWarning(null);
        if (action.mode === 'guaranteed-win') void selectGodMode();
        else vaultStore.update(s => ({...s, winMode:action.mode}));
        return action.mode === 'guaranteed-win' ? 'God mode enabled for all three practice arenas.' : 'Guided Mastery enabled.';
      }
      if (action.kind === 'round') { tour.current = []; handleDealNextRound(arena); return 'Dealt a new practice board.'; }
      if (action.kind === 'auto') {
        if (activeSession.completed) handleDealNextRound(arena);
        setPaused(false); setAutoRunActive(true); return 'Autoplay is running.';
      }
      if (activeSession.completed) return 'This round is complete. Say “next round”.';
      setPaused(false);
      if (activeSession.turn !== 'PLAYER') return 'The opponent has the turn. Its move will finish first.';
      if (autoRunActive) return 'Pause autoplay before giving an individual move.';
      if (action.kind === 'step') { executePlayerOptimalMove(); return status(); }
      const previous = activeSession.history.length;
      if (action.kind === 'cell') {
        const row = action.cell.charCodeAt(0)-65, col = Number(action.cell.slice(1))-1;
        if (arena === 'vault-grid' && row >= 0 && row < gridSession.heights.length && col >= 0 && col < gridSession.heights[row]) handlePlayerChompSelect(row,col);
        else if (arena === 'vault-lock' && row >= 0 && row < 3 && col >= 0 && col < 3 && lockSession.board[row*3+col] === null) handlePlayerLockSelect(row*3+col);
        else return 'That cell is unavailable on this board.';
      }
      if (action.kind === 'take') {
        if (arena !== 'bullion-stacks' || action.count > nimSession.piles[action.pile]) return 'That stack move is unavailable.';
        handlePlayerNimSelect(action.pile,action.count);
      }
      return vaultStore.getSnapshot().sessions[arena].history.length > previous ? status() : 'The move guard intercepted the play. Ask for a hint.';
    }});
  });

  return (
    <div className="space-y-6">
      <section ref={workPanel} tabIndex={-1} aria-label="Live work" className="rounded-xl border border-emerald-800 p-4 text-sm text-zinc-200">
        <button type="button" aria-expanded={liveWork} className="font-semibold text-emerald-300 underline" onClick={() => setLiveWork(open => !open)}>
          {liveWork ? 'Close live work' : 'Open live work'}
        </button>
        <p className="mt-1">Prepare a buyer link for this arena. Operators can also scout paid work and check settled checkout revenue.</p>
        {liveWork && <div className="mt-3 space-y-3">
          <RoundBuyerOffer key={arena} arena={arena} />
          {operator ? <><OmniController /><RevenueScore revision={0} /></> : <a className="underline" href="#pit-lane">Sign in for the work scout and checkout ledger</a>}
        </div>}
      </section>
      {/* Arena & Win Engine Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5C17B]/14 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AB0A4]">
            <span>RISE / Strategy Table</span>
            <span aria-hidden="true">·</span>
            <span>{currentArenaMeta.theorem}</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#F5F1E6] sm:text-3xl">
            {currentArenaMeta.name}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* 3-Arena Switcher (Preserves In-Progress Boards Across Switches) */}
          <div
            role="tablist"
            aria-label="Vault Arenas"
            className="flex items-center gap-1 rounded-lg border border-[#E5C17B]/16 bg-[#0D2119] p-1"
          >
            {ARENA_LIST.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={arena === item.id}
                onClick={() => handleOpenArena(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  arena === item.id
                    ? 'bg-[#D4A843] text-[#091812]'
                    : 'text-[#B8C7BE] hover:text-[#F5F1E6]'
                }`}
              >
                {item.name}
              </button>
            ))}
          </div>

          {scoutStatus && <p role="status" className="text-xs text-emerald-200">{scoutStatus}</p>}
          <button type="button" onClick={() => window.dispatchEvent(new Event('rise:open-xmen'))}
            className="rounded-lg border border-amber-300/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-300/10">
            Use X-Men powers
          </button>
          <button type="button" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event('rise:open-hedge-powers'))}
            className="rounded-lg border border-amber-300/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-300/10">
            Use hedge powers
          </button>
          {/* Win Guarantee Mode Switch */}
          <div
            role="group"
            aria-label="Win Engine Mode"
            className="flex items-center gap-1 rounded-lg border border-[#E5C17B]/16 bg-[#0D2119] p-1"
          >
            <button
              type="button"
              aria-pressed={mode === 'guaranteed-win'}
              onClick={() => {
                setBlunderWarning(null);
                void selectGodMode();
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'guaranteed-win'
                  ? 'bg-[#10B981] text-[#091812]'
                  : 'text-[#B8C7BE] hover:text-[#F5F1E6]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>God mode</span>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'guided-mastery'}
              onClick={() => {
                setBlunderWarning(null);
                vaultStore.update((prev) => ({ ...prev, winMode: 'guided-mastery' }));
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'guided-mastery'
                  ? 'bg-[#10B981] text-[#091812]'
                  : 'text-[#B8C7BE] hover:text-[#F5F1E6]'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Guided Mastery</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => { tour.current = []; handleDealNextRound(arena); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5C17B]/20 bg-[#0D2119] px-3 text-xs font-medium text-[#E8DFC8] transition-colors hover:border-[#D4A843] hover:text-[#F5F1E6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Deal New Board</span>
          </button>

          <button
            type="button"
            onClick={() => setProofModalOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5C17B]/20 bg-[#0D2119] px-3 text-xs font-medium text-[#C2D1C8] transition-colors hover:border-[#D4A843] hover:text-[#F5F1E6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Proofs</span>
          </button>

          <button
            type="button"
            onClick={() =>
              vaultStore.update((prev) => ({ ...prev, soundMuted: !prev.soundMuted }))
            }
            aria-label={store.soundMuted ? 'Unmute tabletop audio' : 'Mute tabletop audio'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5C17B]/18 bg-[#0D2119] px-3 text-xs font-medium text-[#C2D1C8] transition-colors hover:border-[#D4A843] hover:text-[#F5F1E6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {store.soundMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* God Game debug overlay — client-side only, watermarked. */}
      {god?.enabled && god.debug && (
        <div role="status" className="rounded-xl border border-amber-300/50 bg-zinc-900 p-4 text-xs text-amber-100">
          <p className="font-bold uppercase tracking-widest">{GOD_WATERMARK}</p>
          <p className="mt-1">
            Arena {arena} · Turn {activeSession.turn} · Mode {mode}
            {god.plus ? ' · God Mode++ (AI solver-optimal)' : ''} · Time {god.timeScale.toFixed(2)}x
            {god.aiFrozen ? ' · AI frozen' : ''}
          </p>
          <p>
            RNG seed {store.rngSeed} · Raw roll {activeSession.lastRawRoll.toFixed(4)} · Biased roll{' '}
            {activeSession.lastBiasedRoll.toFixed(4)} · Moves {activeSession.history.length} · Overrides{' '}
            {activeSession.overridesUsed}
          </p>
          <p>
            Score — wins {stats.playerWins} · streak {stats.currentStreak} (best {stats.bestStreak}) ·
            blunders intercepted {stats.blundersIntercepted} · overrides triggered {stats.overridesTriggered}
          </p>
          <p>
            Board:{' '}
            {arena === 'vault-grid'
              ? `heights [${gridSession.heights.join(' ')}]`
              : arena === 'bullion-stacks'
                ? `piles [${nimSession.piles.join(' ')}]`
                : `lock [${lockSession.board.map((cell) => (cell === null ? '.' : cell === 'PLAYER' ? 'X' : 'O')).join('')}]`}
          </p>
        </div>
      )}

      {/* Main 12-Col Tabletop Grid */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <section className="relative overflow-hidden rounded-2xl border border-[#E5C17B]/20 bg-[#0B3324] lg:col-span-8">
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0px,transparent_5px,#e5c17b18_6px,#e5c17b18_7px)] opacity-40" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#072117]/75 via-[#0A2E20]/55 to-[#061C13]/85"
          />

          <div className="relative z-10 p-5 sm:p-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5C17B]/16 pb-4">
              <div className="text-sm font-semibold text-[#F5F1E6]">
                {activeSession.turn === 'PLAYER'
                  ? autoRunActive
                    ? 'RISE Co-Pilot is playing guaranteed cuts'
                    : 'Your Turn'
                  : 'Sentinel is yielding a favorable reply…'}
              </div>
              <div className="text-xs text-[#C2D1C8]">
                {mode === 'guaranteed-win'
                  ? `God mode · Practice win protection active`
                  : 'Guided Mastery · Blunder Guard Active'}
              </div>
            </div>

            {effect && <p role="status" className="mb-4 rounded-lg border border-amber-300/30 px-3 py-2 text-sm text-amber-100">
              {effect.text}
            </p>}
            {blunderWarning && (
              <div
                role="alert"
                className="mb-6 flex flex-col justify-between gap-4 rounded-xl border border-[#F59E0B]/45 bg-[#231909]/92 p-4 sm:flex-row sm:items-center"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#FBBF24]" />
                  <div>
                    <div className="text-sm font-semibold text-[#FEF3C7]">
                      Suboptimal Move Intercepted ({blunderWarning.attemptedSummary})
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#FDE68A]/90">
                      {blunderWarning.reason} Recommended:{' '}
                      <strong className="text-[#FFFBEB]">
                        {blunderWarning.recommendedSummary}
                      </strong>
                      .
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={executePlayerOptimalMove}
                    className="rounded-lg bg-[#D4A843] px-3.5 py-2 text-xs font-semibold text-[#091812] transition-colors hover:bg-[#E5BC5E] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Play Optimal Move
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      vaultStore.update((prev) => ({ ...prev, showHint: true }));
                      setBlunderWarning(null);
                    }}
                    className="rounded-lg border border-[#F59E0B]/40 px-3 py-2 text-xs font-medium text-[#FEF3C7] transition-colors hover:border-[#FBBF24] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Show Hint
                  </button>
                </div>
              </div>
            )}

            <div className="py-2">
              {arena === 'vault-grid' && (
                <VaultGridBoard
                  heights={gridSession.heights}
                  disabled={
                    gridSession.turn !== 'PLAYER' || gameState !== 'PLAYING' || autoRunActive
                  }
                  hintMove={effect?.move.arena === 'vault-grid' ? effect.move : chompHint}
                  lastMove={gridSession.lastMove}
                  onSelectBar={handlePlayerChompSelect}
                />
              )}

              {arena === 'bullion-stacks' && (
                <BullionStacksBoard
                  piles={nimSession.piles}
                  disabled={
                    nimSession.turn !== 'PLAYER' || gameState !== 'PLAYING' || autoRunActive
                  }
                  hintMove={effect?.move.arena === 'bullion-stacks' ? effect.move : nimHint}
                  onTakeChips={handlePlayerNimSelect}
                />
              )}

              {arena === 'vault-lock' && (
                <VaultLockBoard
                  board={lockSession.board}
                  winningLine={lockSession.winningLine}
                  disabled={
                    lockSession.turn !== 'PLAYER' || gameState !== 'PLAYING' || autoRunActive
                  }
                  hintIndex={effect?.move.arena === 'vault-lock' ? effect.move.index : lockHint}
                  onSelectCell={handlePlayerLockSelect}
                />
              )}
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5C17B]/16 pt-5">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    vaultStore.update((prev) => ({ ...prev, showHint: !prev.showHint }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    store.showHint
                      ? 'border-[#D4A843] bg-[#D4A843]/15 text-[#F5D689]'
                      : 'border-[#E5C17B]/22 bg-[#082218]/75 text-[#DCE7DF] hover:border-[#D4A843]'
                  }`}
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  <span>{store.showHint ? 'Hide Hint' : 'Show Hint'}</span>
                </button>

                <button
                  type="button"
                  disabled={activeSession.turn !== 'PLAYER' || autoRunActive}
                  onClick={executePlayerOptimalMove}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5C17B]/22 bg-[#082218]/75 px-3.5 py-2 text-xs font-semibold text-[#DCE7DF] transition-colors hover:border-[#D4A843] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#D4A843]" />
                  <span>Auto-Solve Turn</span>
                </button>

                <button
                  type="button"
                  onClick={() => { tour.current = []; setPaused(false); setAutoRunActive((active) => !active); }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoRunActive
                      ? 'border-[#34D399] bg-[#34D399]/15 text-[#A7F3D0]'
                      : 'border-[#E5C17B]/22 bg-[#082218]/75 text-[#DCE7DF] hover:border-[#D4A843]'
                  }`}
                >
                  {autoRunActive ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Pause Auto-Play</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Auto-Play Round</span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                disabled={activeSession.history.length === 0}
                onClick={handleFinishRound}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4A843] px-4 py-2 text-xs font-semibold text-[#091812] transition-colors hover:bg-[#E5BC5E] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                Finish Round
              </button>
            </div>
          </div>
        </section>

        <div className="lg:col-span-4">
          <VaultLedgerPanel
            showMoneyStats={showMoneyStats}
            mode={mode}
            lastRawRoll={activeSession.lastRawRoll}
            lastBiasedRoll={activeSession.lastBiasedRoll}
            saveSequence={store.saveSequence}
            stats={stats}
            insight={solverInsight}
            history={activeSession.history}
          />
        </div>
      </div>

      {gameState === 'ROUND_SUMMARY' && roundSummary && roundSummary !== reviewedRound && (
        <RoundSummaryOverlay
          summary={roundSummary}
          workStatus={operator ? scoutStatus : ''}
          onReviewWork={() => {
            setReviewedRound(roundSummary);
            setLiveWork(true);
            workPanel.current?.focus();
          }}
          streak={stats.currentStreak}
          onPlayAgain={() => handleDealNextRound(arena)}
          onSwitchMode={() =>
            handleDealNextRound(
              arena,
              mode === 'guaranteed-win' ? 'guided-mastery' : 'guaranteed-win'
            )
          }
        />
      )}

      <ProofRulesModal open={proofModalOpen} onClose={() => setProofModalOpen(false)} />
    </div>
  );
}
