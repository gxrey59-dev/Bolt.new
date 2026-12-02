export type ArenaId = 'vault-grid' | 'bullion-stacks' | 'vault-lock';

/**
 * guaranteed-win: Controlled RNG + Success-Condition Override guarantee the player wins every round.
 * guided-mastery: Exact optimal solver + Blunder Guard prevent any losing branch while teaching optimal play.
 */
export type WinEngineMode = 'guaranteed-win' | 'guided-mastery';

export type GameState = 'TITLE_MENU' | 'PLAYING' | 'ROUND_SUMMARY';

export type TurnOwner = 'PLAYER' | 'RUFLO';

export type RoundOutcome = 'PLAYER_WIN' | 'CASHED_OUT';

export interface MoveRecord {
  id: string;
  turnNumber: number;
  actor: TurnOwner;
  summary: string;
  mathNote: string;
  potDelta: number;
}

export interface SolverInsight {
  statusLabel: string;
  formula: string;
  explanation: string;
  stateSpaceLabel: string;
  advantage: 'PLAYER';
}

export interface BlunderWarning {
  attemptedSummary: string;
  reason: string;
  recommendedSummary: string;
}

export interface RoundSummaryData {
  outcome: RoundOutcome;
  arena: ArenaId;
  mode: WinEngineMode;
  payout: number;
  multiplier: number;
  movesPlayed: number;
  overridesUsed: number;
  headline: string;
  detail: string;
}

export interface VaultStats {
  bankroll: number;
  playerWins: number;
  playerCashouts: number;
  playerLosses: number; // Permanently 0 by win-condition guarantee
  currentStreak: number;
  bestStreak: number;
  overridesTriggered: number;
  blundersIntercepted: number;
  sessionsRestored: number;
}

export const INITIAL_VAULT_STATS: VaultStats = {
  bankroll: 5000,
  playerWins: 0,
  playerCashouts: 0,
  playerLosses: 0,
  currentStreak: 0,
  bestStreak: 0,
  overridesTriggered: 0,
  blundersIntercepted: 0,
  sessionsRestored: 0,
};

export interface ArenaMeta {
  id: ArenaId;
  name: string;
  shortLabel: string;
  tagline: string;
  theorem: string;
  potBonus: number;
}

export const ARENA_LIST: ArenaMeta[] = [
  {
    id: 'vault-grid',
    name: 'Vault Grid',
    shortLabel: '5×7 Bullion Chomp',
    tagline:
      'Sweep gold bars across the upper-right staircase while Controlled RNG and Alarm Override guarantee every vault clears in your favor.',
    theorem: '792-State Solver · Alarm Win Override',
    potBonus: 2500,
  },
  {
    id: 'bullion-stacks',
    name: 'Bullion Stacks',
    shortLabel: '4-Column Nim',
    tagline:
      'Claim chips from any stack with XOR-biased vaults and yielding replies that lock your path to the final bullion chip.',
    theorem: 'Biased XOR Parity · Guaranteed Final Claim',
    potBonus: 2000,
  },
  {
    id: 'vault-lock',
    name: 'Vault Lock',
    shortLabel: '3×3 Sovereign Dial',
    tagline:
      'Seal three golden crowns across the vault dial. Controlled AI replies and Golden Wildcard checks convert every finish into a victory.',
    theorem: 'Guided Fork RNG · Wildcard Win Check',
    potBonus: 1500,
  },
];
