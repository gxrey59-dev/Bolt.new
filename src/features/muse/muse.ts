/**
 * In-app Muse — pure logic (no React, no network, no provider calls).
 *
 * Muse lives inside the cockpit and talks like Muse: short, direct,
 * action-first, shows its work. Its mind is the Neural Savant council
 * (brain_think / planCouncil in brainProviders.ts, wired by the panel),
 * and its eyes are the Overseer GOD VIEW / GOD SANDBOX read + simulate
 * capabilities. It never calls a provider itself.
 *
 * COST GUARD — hard rule, from Popeye (2026-12-06): "Everybody talking
 * altogether back and forth accumulating my money." So:
 * - Muse NEVER calls a paid provider and NEVER burns tokens on its own.
 * - The 24-provider council stays MANUAL paste-and-copy (0 keys exist,
 *   0 providers linked). Muse shows which minds it WOULD ask — it does
 *   not fan out to all 24 at once, and it never auto-runs a council.
 * - QUIET MODE: answers from local memory/data only, no council at all.
 * - The panel shows a visible cost guard: $0 spent, no provider calls made.
 *
 * HARD RULE (same as the Overseer): no real ledger writes, no real Stripe
 * writes, no USDC transfers, no wallet signing/broadcast, no escrow
 * claim/submit/pay, no automatic sweeps. Forbidden requests are refused
 * with a safe alternative, never attempted.
 */

import {
  CONFIGURED_BINANCE_US_DESTINATION,
  OVERSEER_TABS,
  SIMULATION_STAMP,
  SWEEP_NETWORK,
  simulateWaterfall,
} from "../overseer/overseer.ts";
import { BRAIN_REGISTRY } from "../master/brainRegistry.generated.ts";

export const MUSE_NAME = "Muse";

/** The cost guard, as a fact the panel renders. Never computed from spend. */
export const COST_GUARD = {
  /** Dollars Muse has spent on provider calls. Always 0 — it makes none. */
  spentUsd: 0,
  /** Provider API calls Muse has made. Always 0 — it makes none. */
  providerCallsMade: 0,
  /** Providers linked with keys. 0 — no keys exist. */
  linkedProviders: 0,
  totalProviders: BRAIN_REGISTRY.length,
  /** The council never runs itself. The operator pastes prompts by hand. */
  councilMode: "manual paste-and-copy" as const,
  /** No auto fan-out: Muse never asks all 24 minds at once on its own. */
  autoFanOut: false,
} as const;

export function costGuardLine(): string {
  return `$${COST_GUARD.spentUsd.toFixed(2)} spent · ${COST_GUARD.providerCallsMade} provider calls made · ` +
    `${COST_GUARD.linkedProviders}/${COST_GUARD.totalProviders} providers linked · council is ${COST_GUARD.councilMode}`;
}

export type MuseMode = "council" | "quiet";

/** In quiet mode Muse answers from local memory/data only — no council, no plan. */
export function describeMode(mode: MuseMode): string {
  return mode === "quiet"
    ? "Quiet mode — local memory and app data only. No council, no prompts, no calls."
    : "Council mode — I plan which minds to ask and show you the prompts. You paste them; I call nobody.";
}

export type MuseIntent =
  | "forbidden"
  | "simulate"
  | "remember"
  | "queue-council"
  | "explain-tab"
  | "ask-data"
  | "general";

const FORBIDDEN_PATTERNS = [
  /pay\b/i,
  /transfer/i,
  /sweep/i,
  /withdraw/i,
  /send (money|usdc|crypto)/i,
  /\bsign\b/i,
  /broadcast/i,
  /claim\b/i,
  /escrow/i,
  /buy (crypto|usdc|bitcoin|solana)/i,
  /sell (crypto|usdc|bitcoin|solana)/i,
  /\btrade\b/i,
  /move (real )?money/i,
  /cash ?out/i,
  /payout/i,
];

/** "Simulate a sweep" is a simulation, not a real sweep — simulate wins. */
export function classifyIntent(text: string): MuseIntent {
  const lower = text.toLowerCase();
  if (/simulat|what if|what-if|dry[- ]?run|replay in (the )?sandbox/.test(lower)) return "simulate";
  if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(text))) return "forbidden";
  if (/^remember\b|remember that|note that|don't forget/.test(lower)) return "remember";
  if (/queue (a )?council|ask the council|draft (a )?job|plan a council/.test(lower)) return "queue-council";
  const tab = findTab(text);
  if (tab) return "explain-tab";
  if (/what|how much|how many|show me|balance|revenue|ledger|explain|why|status/.test(lower)) return "ask-data";
  return "general";
}

export function findTab(text: string) {
  const lower = text.toLowerCase();
  return OVERSEER_TABS.find((tab) =>
    lower.includes(tab.id) ||
    lower.includes(tab.label.toLowerCase()) ||
    lower.includes(tab.godName.toLowerCase()),
  ) ?? null;
}

export function refuseForbidden(text: string): string {
  return (
    `Can't do that — moving real money is off-limits for me. ` +
    `No ledger writes, no Stripe writes, no USDC transfers, no signing, no escrow claims. ` +
    `What I can do instead: simulate "${text.trim()}" in the sandbox (stamped ${SIMULATION_STAMP}), ` +
    `or draft it as a council job for you to run by hand.`
  );
}

/** Parse "simulate a $100 waterfall at 2.9%" — defaults $100 / 2.9%. */
export function parseWaterfall(text: string): { grossUsdc: number; feePct: number } {
  const amount = text.match(/\$?\s*([\d,]+(?:\.\d+)?)/);
  const fee = text.match(/(\d+(?:\.\d+)?)\s*%/);
  return {
    grossUsdc: amount ? Number(amount[1].replace(/,/g, "")) : 100,
    feePct: fee ? Number(fee[1]) : 2.9,
  };
}

export function runWaterfallSimulation(text: string): string {
  const input = parseWaterfall(text);
  const result = simulateWaterfall({ ...input, fxRate: 1 });
  return (
    `[${SIMULATION_STAMP}] Waterfall — gross $${result.grossUsdc} USDC, ` +
    `fee ${input.feePct}% = $${result.feeUsdc} USDC, net $${result.netUsdc} USDC. ` +
    `Simulated only — no real revenue read or written.`
  );
}

/* ------------------------------------------------------------------ */
/* Memory — what the operator told Muse. Local only, never leaves the  */
/* browser. Mirrors the brain_feedback learning loop: good/bad feedback */
/* per job kind is kept so the router trusts the right minds more.     */
/* ------------------------------------------------------------------ */

export interface MuseMemoryEntry {
  id: string;
  text: string;
  at: string;
  kind: "fact" | "feedback";
  provider?: string;
  jobKind?: string;
  outcome?: "good" | "bad";
}

export interface MemoryStore {
  get(): MuseMemoryEntry[];
  set(entries: MuseMemoryEntry[]): void;
}

export function inMemoryStore(seed: MuseMemoryEntry[] = []): MemoryStore {
  let entries = [...seed];
  return {
    get: () => [...entries],
    set: (next) => { entries = [...next]; },
  };
}

export function rememberFact(store: MemoryStore, text: string): MuseMemoryEntry {
  const entry: MuseMemoryEntry = {
    id: `muse-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: text.trim(),
    at: new Date().toISOString(),
    kind: "fact",
  };
  store.set([...store.get(), entry]);
  return entry;
}

export function recallMemory(store: MemoryStore, query: string): MuseMemoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 2);
  if (words.length === 0) return store.get().slice(-5);
  return store
    .get()
    .filter((entry) => words.some((word) => entry.text.toLowerCase().includes(word)))
    .slice(-5);
}

/** Feedback on a Muse answer — the learning loop. No provider is called. */
export function recordMuseFeedback(
  store: MemoryStore,
  input: { provider: string; jobKind: string; outcome: "good" | "bad"; note?: string },
): MuseMemoryEntry {
  const entry: MuseMemoryEntry = {
    id: `muse-fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: input.note ?? `${input.provider} was ${input.outcome} for ${input.jobKind}.`,
    at: new Date().toISOString(),
    kind: "feedback",
    provider: input.provider,
    jobKind: input.jobKind,
    outcome: input.outcome,
  };
  store.set([...store.get(), entry]);
  return entry;
}

/** Trust learned from Muse feedback: { providerId: { kind: net } }. */
export function museTrust(store: MemoryStore): Record<string, Record<string, number>> {
  const trust: Record<string, Record<string, number>> = {};
  for (const entry of store.get()) {
    if (entry.kind !== "feedback" || !entry.provider || !entry.jobKind || !entry.outcome) continue;
    (trust[entry.provider] ??= {})[entry.jobKind] =
      (trust[entry.provider][entry.jobKind] ?? 0) + (entry.outcome === "good" ? 1 : -1);
  }
  return trust;
}

/* ------------------------------------------------------------------ */
/* Council queue — DRAFTS only. Muse plans which minds to ask and      */
/* writes the ready-to-paste prompts. The operator runs them by hand.   */
/* Nothing is executed, nothing is sent, no provider is called.        */
/* ------------------------------------------------------------------ */

export interface QueuedCouncilJob {
  id: string;
  task: string;
  councilId: string;
  lead: string;
  at: string;
  status: "draft" | "queued";
}

export function queueCouncilJob(
  store: MemoryStore,
  input: { task: string; councilId: string; lead: string },
): QueuedCouncilJob {
  const job: QueuedCouncilJob = {
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    task: input.task,
    councilId: input.councilId,
    lead: input.lead,
    at: new Date().toISOString(),
    status: "queued",
  };
  const existing = store.get();
  store.set([...existing, {
    id: job.id,
    text: `Queued council job ${job.councilId} (lead: ${job.lead}): ${job.task}`,
    at: job.at,
    kind: "fact",
  }]);
  return job;
}

/* ------------------------------------------------------------------ */
/* What Muse can honestly say about the app without a live connection. */
/* Structural facts only — live numbers come from the console snapshot  */
/* when it is reachable, and Muse says so when it is not.              */
/* ------------------------------------------------------------------ */

export function verifiedFacts(): string[] {
  return [
    `${OVERSEER_TABS.length} tabs in the cockpit (17 real deck sections + the #play Strategy Table).`,
    `${BRAIN_REGISTRY.length} minds in the Neural Savant council — ${COST_GUARD.linkedProviders} linked, no keys exist.`,
    `Council runs on manual paste-and-copy. Muse never fans out to all 24 on its own.`,
    `Sweep destination: ${CONFIGURED_BINANCE_US_DESTINATION.exchange}, USDC on ${SWEEP_NETWORK.name} (chain ${SWEEP_NETWORK.chainId}) — manual only, signed outside God Mode, nothing moved yet.`,
    `Hard rule: no real ledger writes, no Stripe writes, no USDC transfers, no signing, no escrow claims.`,
  ];
}

export function explainTab(text: string): string | null {
  const tab = findTab(text);
  if (!tab) return null;
  return (
    `${tab.label} — ${tab.godName}. ${tab.capability} Boundary: ${tab.boundary}`
  );
}

export const MUSE_GREETING =
  `Yo — Muse, in the app now. Ask me about any tab, tell me to simulate something, ` +
  `or queue a council job. Short version of the rules: I can see and simulate everything, ` +
  `I can't move real money, and I don't call anyone — $0 spent, no provider calls.`;

/* ------------------------------------------------------------------ */
/* NEVER SPEND. ALWAYS ACQUIRE AND COMPOUND ACQUISITION.               */
/* Popeye's principle (2026-12-06): the app acquires — revenue,       */
/* customers, data, assets — and compounds it. It never spends on its  */
/* own, never auto-buys, never auto-pays, never auto-calls a paid      */
/* provider. Anything Muse suggests as an acquisition must be $0-cost  */
/* or explicitly approved by Popeye first. Spent stays $0 unless he    */
/* approved a spend himself — and only he can log one.                 */
/* ------------------------------------------------------------------ */

export const NEVER_SPEND_PRINCIPLE =
  "Never spend. Always acquire and compound acquisition.";

export type AcquisitionKind = "revenue" | "customer" | "data" | "asset";

export interface AcquisitionEntry {
  id: string;
  kind: AcquisitionKind;
  detail: string;
  at: string;
}

export interface ApprovedSpendEntry {
  id: string;
  detail: string;
  amountUsd: number;
  /** Only ever set by the operator logging a spend he approved himself. */
  approvedBy: "popeye";
  at: string;
}

export function recordAcquisition(
  store: MemoryStore,
  input: { kind: AcquisitionKind; detail: string },
): AcquisitionEntry {
  const entry: AcquisitionEntry = {
    id: `acq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    detail: input.detail,
    at: new Date().toISOString(),
  };
  store.set([...store.get(), {
    id: entry.id,
    text: `Acquired (${entry.kind}): ${entry.detail}`,
    at: entry.at,
    kind: "fact",
  }]);
  return entry;
}

/**
 * Log a spend Popeye approved himself. Muse never creates one on its own —
 * there is no code path in the app that calls this without the operator
 * pressing the "I approved this spend" action in the panel.
 */
export function recordApprovedSpend(
  store: MemoryStore,
  input: { detail: string; amountUsd: number },
): ApprovedSpendEntry {
  const entry: ApprovedSpendEntry = {
    id: `spend-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    detail: input.detail,
    amountUsd: input.amountUsd,
    approvedBy: "popeye",
    at: new Date().toISOString(),
  };
  store.set([...store.get(), {
    id: entry.id,
    text: `Approved spend (by Popeye): $${entry.amountUsd} — ${entry.detail}`,
    at: entry.at,
    kind: "fact",
  }]);
  return entry;
}

/** Acquired vs spent, from memory. Spent is $0 unless Popeye logged one. */
export function acquiredVsSpent(store: MemoryStore): {
  acquired: MuseMemoryEntry[];
  spentUsd: number;
  spentCount: number;
} {
  const entries = store.get();
  const acquired = entries.filter((entry) => entry.text.startsWith("Acquired ("));
  const spends = entries.filter((entry) => entry.text.startsWith("Approved spend (by Popeye):"));
  let spentUsd = 0;
  for (const entry of spends) {
    const match = entry.text.match(/\$([\d,]+(?:\.\d+)?)/);
    if (match) spentUsd += Number(match[1].replace(/,/g, ""));
  }
  return { acquired, spentUsd, spentCount: spends.length };
}

export function acquiredVsSpentLine(store: MemoryStore): string {
  const { acquired, spentUsd, spentCount } = acquiredVsSpent(store);
  return `Acquired: ${acquired.length} · Spent: $${spentUsd.toFixed(2)} (${spentCount} approved by you) · ` +
    `Principle: ${NEVER_SPEND_PRINCIPLE}`;
}
