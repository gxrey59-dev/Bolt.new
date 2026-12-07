/**
 * VAULT OVERSEER — pure logic (no React, no network).
 *
 * Hard rule, enforced here and in the `overseer` Edge Function:
 * God Mode can see everything and simulate everything, but it can NEVER
 * move real money: no real ledger writes, no real Stripe writes, no USDC
 * transfers, no wallet signing/broadcast, no escrow claim/submit/pay,
 * no automatic sweeps. Anything in FORBIDDEN_CAPABILITIES is rejected
 * before it is even attempted.
 *
 * The 17 tabs below are the app's REAL deck sections (see
 * src/features/master/deckSections.ts). Popeye's 17-item God Mode map is
 * laid over them best-fit; the Strategy Game is not a deck section — it
 * lives on the #play route. Reputation has no dedicated deck section: it
 * is audit-derived, so it is covered by the Logs / Audit row.
 */

export type OverseerCapability =
  | 'read'
  | 'simulate'
  | 'sandbox_write'
  | 'game_god';

export const ALLOWED_CAPABILITIES: readonly OverseerCapability[] = [
  'read',
  'simulate',
  'sandbox_write',
  'game_god',
];

/** Anything here is refused by the client gate AND the Edge Function. */
export const FORBIDDEN_CAPABILITIES = [
  'real_write',
  'sign',
  'pay',
  'claim',
  'submit',
  'broadcast',
  'live_stripe_write',
  'usdc_transfer',
  'escrow_claim',
  'escrow_submit',
  'escrow_pay',
  'auto_sweep',
] as const;

export type ForbiddenCapability = (typeof FORBIDDEN_CAPABILITIES)[number];

export function isForbiddenCapability(value: string): value is ForbiddenCapability {
  return (FORBIDDEN_CAPABILITIES as readonly string[]).includes(value);
}

export function validateCapability(
  value: string,
): { allowed: true; capability: OverseerCapability } | { allowed: false; reason: string } {
  if (isForbiddenCapability(value)) {
    return {
      allowed: false,
      reason: `Forbidden capability "${value}": God Mode never moves real money.`,
    };
  }
  if ((ALLOWED_CAPABILITIES as readonly string[]).includes(value)) {
    return { allowed: true, capability: value as OverseerCapability };
  }
  return { allowed: false, reason: `Unknown capability "${value}".` };
}

export interface OverseerTab {
  /** Real deck-section id (or "play" for the #play route). */
  id: string;
  /** Real tab label shown in the app. */
  label: string;
  /** Popeye's God Mode capability name for this tab. */
  godName: string;
  capability: string;
  boundary: string;
}

export const OVERSEER_TABS: readonly OverseerTab[] = [
  {
    id: 'command', label: 'COMMAND', godName: 'Dashboard / Overview',
    capability: 'Omniscient widgets, time scrubber, real-vs-sim KPI toggle, drill-down to any entity.',
    boundary: 'Real data read-only.',
  },
  {
    id: 'sales', label: 'SALES', godName: 'Revenue',
    capability: 'Simulate revenue waterfalls, fees, FX, payout scenarios; compare real vs sim.',
    boundary: 'No real revenue write.',
  },
  {
    id: 'ledger', label: 'LEDGER', godName: 'Vault Ledger',
    capability: 'X-ray every row, lineage graph, immutable diff, replay any transaction path.',
    boundary: 'Real ledger read-only; sandbox ledger separate.',
  },
  {
    id: 'verifier', label: 'VERIFIER', godName: 'Reconciliation',
    capability: 'Replay reconciliation, inject failures, auto-suggest fixes, rollback sandbox state.',
    boundary: 'Cannot "fix" the real ledger.',
  },
  {
    id: 'mint', label: 'MINT', godName: 'Stripe',
    capability: 'View events/webhooks, replay webhooks in sandbox, simulate refunds/failures/disputes.',
    boundary: 'Stripe test mode only; no live API writes.',
  },
  {
    id: 'house', label: 'HOUSE', godName: 'Supabase / DB',
    capability: 'Schema explorer, RLS tester, query plan analyzer, sandbox mirror queries.',
    boundary: 'Production read-only; sandbox writes only.',
  },
  {
    id: 'forge', label: 'FORGE', godName: 'Edge Functions',
    capability: 'Trace invocations, replay with mock payloads, latency/error injection.',
    boundary: 'No production invoke with side effects.',
  },
  {
    id: 'wallets', label: 'WALLETS', godName: 'Wallets / EVM',
    capability: 'Inspect balances, nonces, policies, pending tx; policy simulator.',
    boundary: 'No signing, no broadcasting.',
  },
  {
    id: 'contracts', label: 'CONTRACTS', godName: 'Base USDC',
    capability: 'Simulate checkout/clearing, trace blocks, preflight transfers.',
    boundary: 'No real USDC transfer.',
  },
  {
    id: 'queue', label: 'QUEUE', godName: 'Escrow / MoltJobs',
    capability: 'Escrow lock-state simulator, preflight inspector, listing-mismatch drills.',
    boundary: 'No claim, submit, or pay.',
  },
  {
    id: 'stream', label: 'STREAM', godName: 'Discovery / Omni',
    capability: 'Manual scan trigger with backoff, dedupe explainer, candidate replay.',
    boundary: 'Cannot bypass 5-minute backoff or create revenue.',
  },
  {
    id: 'play', label: 'STRATEGY TABLE', godName: 'Strategy Game / #play',
    capability: 'Full God Game: invincibility, time control, AI freeze, spawn, debug overlay, God Mode++.',
    boundary: 'Non-redeemable; separate leaderboard; watermarked.',
  },
  {
    id: 'dyno', label: 'DYNO', godName: 'Reports',
    capability: 'Generate sandbox reports, real-vs-sim comparisons, export with SIMULATION stamp.',
    boundary: 'No real revenue export.',
  },
  {
    id: 'alerts', label: 'ALERTS', godName: 'Alerts',
    capability: 'Simulate alert storms, mute in sandbox, test escalation paths.',
    boundary: 'No real paging/mute.',
  },
  {
    id: 'reputation', label: 'REPUTATION', godName: 'Logs / Audit',
    capability: 'Immutable audit search, timeline replay, correlation across tabs. Reputation is audit-derived.',
    boundary: 'Read-only.',
  },
  {
    id: 'throttle', label: 'THROTTLE', godName: 'Settings / Feature Flags',
    capability: 'Sandbox flag changes, config diff, dry-run rollout.',
    boundary: 'No prod change without second approval.',
  },
  {
    id: 'fleet', label: 'FLEET', godName: 'Operator / Admin',
    capability: 'Role matrix, session control, kill switch, MFA enforcement. Runbook procedures live here.',
    boundary: 'Operator-only; every action logged.',
  },
  {
    id: 'runbook', label: 'RUNBOOK', godName: 'Runbook',
    capability: 'Operating procedures, kill-switch procedure, escalation runbook.',
    boundary: 'Read-only procedures; changes are operator-only and logged.',
  },
];

/* ------------------------------------------------------------------ */
/* Sandbox ledger — isolated, in-memory until the Edge Function +      */
/* sandbox tables are deployed. Nothing here touches the real ledger.  */
/* ------------------------------------------------------------------ */

export interface SandboxLedgerEntry {
  id: string;
  kind: 'receipt' | 'sweep' | 'adjustment' | 'injected-failure';
  amountUsdc: number;
  note: string;
  at: string;
}

export interface SandboxDiff {
  entryId: string;
  field: string;
  realValue: string;
  sandboxValue: string;
}

export function sandboxDiff(
  real: SandboxLedgerEntry[],
  sandbox: SandboxLedgerEntry[],
): SandboxDiff[] {
  const diffs: SandboxDiff[] = [];
  const realById = new Map(real.map((entry) => [entry.id, entry]));
  for (const entry of sandbox) {
    const base = realById.get(entry.id);
    if (!base) {
      diffs.push({ entryId: entry.id, field: 'presence', realValue: 'absent', sandboxValue: 'present (sandbox-only)' });
      continue;
    }
    if (base.amountUsdc !== entry.amountUsdc) {
      diffs.push({
        entryId: entry.id, field: 'amountUsdc',
        realValue: String(base.amountUsdc), sandboxValue: String(entry.amountUsdc),
      });
    }
    if (base.kind !== entry.kind) {
      diffs.push({ entryId: entry.id, field: 'kind', realValue: base.kind, sandboxValue: entry.kind });
    }
  }
  return diffs;
}

/** Pure revenue-waterfall simulation. No real revenue is read or written. */
export function simulateWaterfall(input: { grossUsdc: number; feePct: number; fxRate: number }) {
  const fee = (input.grossUsdc * input.feePct) / 100;
  const netUsdc = input.grossUsdc - fee;
  return {
    grossUsdc: input.grossUsdc,
    feeUsdc: Number(fee.toFixed(6)),
    netUsdc: Number(netUsdc.toFixed(6)),
    netLocal: Number((netUsdc * input.fxRate).toFixed(2)),
  };
}

/* ------------------------------------------------------------------ */
/* God Game — separate leaderboard, watermark, certification.          */
/* ------------------------------------------------------------------ */

export const GOD_LEADERBOARD_KEY = 'overseer.godLeaderboard.v1';
export const GOD_GAME_FLAG_KEY = 'overseer.godGame.v1';
export const GOD_BADGE_KEY = 'overseer.godCertificationBadge.v1';
export const GOD_WATERMARK = 'GOD MODE — NON-REDEEMABLE';

export interface GodLeaderboardEntry {
  arena: string;
  moves: number;
  mode: string;
  at: string;
}

export function recordGodWin(
  board: GodLeaderboardEntry[],
  entry: GodLeaderboardEntry,
): GodLeaderboardEntry[] {
  return [...board, entry].slice(-50);
}

/**
 * Certification run: to leave God Game the operator must complete one
 * round under normal rules — guided-mastery, no hints, no auto-play,
 * no god assists. Pass = badge only, no cash.
 */
export interface CertificationState {
  started: boolean;
  assistsUsed: boolean;
  passed: boolean;
}

export function certificationPass(state: CertificationState): boolean {
  return state.started && !state.assistsUsed;
}

/* ------------------------------------------------------------------ */
/* Sweep destinations — MANUAL, operator-only, signed outside God Mode */
/* ------------------------------------------------------------------ */

export type SweepExchange = 'binance-us' | 'coinbase';

export const SWEEP_NETWORK = {
  name: 'Base',
  chainId: 8453,
  chainIdHex: '0x2105',
  asset: 'USDC',
} as const;

/**
 * Configured Binance.US sweep destination, supplied by Popeye and
 * CONFIRMED by him as a USDC on Base address. Nothing has been moved
 * to it. The sweep itself still requires a real wallet signature
 * outside God Mode, on Base, to exactly this address.
 */
export const CONFIGURED_BINANCE_US_DESTINATION = {
  exchange: 'binance-us' as SweepExchange,
  address: '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098',
  network: 'base',
  asset: 'USDC',
  confirmedByOwner: true,
  confirmedNote: 'Popeye confirmed 2026-12-06: this is a USDC on Base address.',
} as const;

/** Coinbase is the alternate destination. No address is on file. */
export const CONFIGURED_COINBASE_DESTINATION = {
  exchange: 'coinbase' as SweepExchange,
  address: null as string | null,
  network: 'base',
  asset: 'USDC',
  confirmedByOwner: false,
  confirmedNote: 'No Coinbase deposit address on file — Popeye must supply it from inside his Coinbase account.',
} as const;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function validateSweepDestination(input: {
  exchange: SweepExchange;
  address: string;
  primaryWallet?: string;
  secondaryWallet?: string;
}): { valid: true } | { valid: false; errors: string[] } {
  const errors: string[] = [];
  const address = input.address.trim();
  if (!EVM_ADDRESS.test(address)) {
    errors.push('Deposit address must be a 0x EVM address (40 hex characters).');
  }
  if (input.primaryWallet && address.toLowerCase() === input.primaryWallet.toLowerCase()) {
    errors.push('Destination must not be the primary checkout wallet.');
  }
  if (input.secondaryWallet && address.toLowerCase() === input.secondaryWallet.toLowerCase()) {
    errors.push('Destination must not be the secondary wallet — pick the exchange address.');
  }
  if (input.exchange === 'coinbase' && !address) {
    errors.push('No Coinbase deposit address on file.');
  }
  return errors.length ? { valid: false, errors } : { valid: true };
}

export const EXIT_CONFIRMATION =
  'All simulated state discarded. No real signature/payment/clearing occurred.';

export const SIMULATION_STAMP = 'SIMULATION';
