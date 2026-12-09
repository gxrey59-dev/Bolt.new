// Pure helpers for the Capital Agent (OOBE / Steve Capital challenge).
// No Deno or network imports, so this file runs under Deno (edge function)
// and under node (unit tests). No prices are ever invented here: plans are
// denominated in USD and the operator's wallet prices the swap at execution
// time. The server never signs and never moves funds.

export const LISTING_URL =
  "https://superteam.fun/earn/listing/build-an-autonomous-capital-agent-on-solana-and-compete-for-dollar500-in-rewards/";
export const STEVE_CAPITAL_URL = "https://steve.oobeprotocol.ai/";
export const OOBE_URL = "https://www.oobeprotocol.ai/";

// Minimum agent-wallet funding the listing requires (USDC or SOL equiv).
export const MIN_FUNDING_USD = 20;

// Venues named in the listing's Steve Capital ecosystem scope.
export const VENUES = [
  "jupiter-swap",
  "kamino-lend",
  "orca-lp",
  "raydium-lp",
  "meteora-vault",
] as const;
export type Venue = (typeof VENUES)[number];

export const VENUE_LABELS: Record<Venue, string> = {
  "jupiter-swap": "Jupiter spot swap",
  "kamino-lend": "Kamino lending / yield",
  "orca-lp": "Orca liquidity",
  "raydium-lp": "Raydium liquidity",
  "meteora-vault": "Meteora vault",
};

export interface Guardrails {
  /** Hard ceiling for any single transaction, USD. */
  maxPerTxUsd: number;
  /** Hard ceiling for all agent-routed value in a rolling 24h, USD. */
  max24hUsd: number;
  /** No single venue may hold more than this share of a plan, percent. */
  maxSingleVenuePct: number;
  /** USD kept unallocated as reserve (covers the listing's $20 minimum funding). */
  minReserveUsd: number;
  /** Maximum legs a single plan may split into. */
  maxLegs: number;
}

export const DEFAULT_GUARDRAILS: Guardrails = {
  maxPerTxUsd: 25,
  max24hUsd: 100,
  maxSingleVenuePct: 40,
  minReserveUsd: MIN_FUNDING_USD,
  maxLegs: 10,
};

export interface AllocationInput {
  venue: string;
  /** Share of the deployable capital, percent. Must sum to 100 across legs. */
  pct: number;
}

export interface PlanLeg {
  venue: Venue;
  label: string;
  pct: number;
  usd: number;
  /** True when this leg fits under the per-tx ceiling as a single route. */
  withinPerTxCeiling: boolean;
  /** A leg above the per-tx ceiling is split into this many sub-routes. */
  subRoutes: number;
}

export interface AllocationPlan {
  planId: string;
  mode: "simulation" | "live";
  totalUsd: number;
  reserveUsd: number;
  deployableUsd: number;
  legs: PlanLeg[];
  guardrails: Guardrails;
  checks: { name: string; passed: boolean; detail: string }[];
  /** False when any check failed — the plan must not be executed as-is. */
  allChecksPassed: boolean;
  createdAt: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Validate a plan request. Returns the first problem, or null. */
export function validatePlanInput(
  totalUsd: unknown,
  allocations: unknown,
  guardrails: Guardrails,
): string | null {
  if (typeof totalUsd !== "number" || !Number.isFinite(totalUsd) || totalUsd <= 0) {
    return "totalUsd must be a positive number.";
  }
  if (totalUsd < guardrails.minReserveUsd) {
    return `totalUsd ($${totalUsd}) is below the minimum reserve of $${guardrails.minReserveUsd} — the listing requires at least ${MIN_FUNDING_USD} USDC (or SOL equivalent) in the agent wallet.`;
  }
  if (!Array.isArray(allocations) || allocations.length === 0) {
    return "allocations must be a non-empty array of { venue, pct }.";
  }
  if (allocations.length > guardrails.maxLegs) {
    return `At most ${guardrails.maxLegs} allocation legs per plan.`;
  }
  let sum = 0;
  const seen = new Set<string>();
  for (const a of allocations as AllocationInput[]) {
    if (!VENUES.includes(a.venue as Venue)) {
      return `Unknown venue "${a.venue}". Allowed: ${VENUES.join(", ")}.`;
    }
    if (seen.has(a.venue)) return `Venue "${a.venue}" appears twice.`;
    seen.add(a.venue);
    if (typeof a.pct !== "number" || !Number.isFinite(a.pct) || a.pct <= 0) {
      return `Allocation pct for "${a.venue}" must be a positive number.`;
    }
    if (a.pct > guardrails.maxSingleVenuePct) {
      return `"${a.venue}" at ${a.pct}% exceeds the ${guardrails.maxSingleVenuePct}% single-venue cap.`;
    }
    sum += a.pct;
  }
  if (Math.abs(sum - 100) > 0.001) {
    return `Allocation percentages sum to ${sum}%, they must sum to 100%.`;
  }
  return null;
}

/**
 * Build an allocation plan. Pure math only — nothing here touches a chain.
 * The reserve stays unallocated; deployable capital is split by pct; any leg
 * above the per-tx ceiling is recorded as split into sub-routes so no single
 * route ever breaches the ceiling.
 */
export function buildAllocationPlan(
  totalUsd: number,
  allocations: AllocationInput[],
  guardrails: Guardrails,
  mode: "simulation" | "live",
): AllocationPlan {
  const reserveUsd = Math.min(guardrails.minReserveUsd, totalUsd);
  const deployableUsd = round2(totalUsd - reserveUsd);
  const legs: PlanLeg[] = allocations.map((a) => {
    const usd = round2((deployableUsd * a.pct) / 100);
    const subRoutes = Math.max(1, Math.ceil(usd / guardrails.maxPerTxUsd));
    return {
      venue: a.venue as Venue,
      label: VENUE_LABELS[a.venue as Venue],
      pct: a.pct,
      usd,
      withinPerTxCeiling: subRoutes === 1,
      subRoutes,
    };
  });
  // Rounding each leg to cents can drift the legs' sum away from
  // deployableUsd (e.g. 33.33/33.33/33.34 of $80 sums to $79.99, leaving
  // $0.01 unallocated and invisible). Fold the drift into the largest leg
  // so the legs always sum to deployableUsd exactly, then re-derive that
  // leg's split — a drift-adjusted leg can cross the per-tx ceiling.
  const legSum = round2(legs.reduce((s, l) => s + l.usd, 0));
  const drift = round2(deployableUsd - legSum);
  if (drift !== 0 && legs.length > 0) {
    const largest = legs.reduce((best, l) => (l.usd > best.usd ? l : best), legs[0]);
    largest.usd = round2(largest.usd + drift);
    largest.subRoutes = Math.max(1, Math.ceil(largest.usd / guardrails.maxPerTxUsd));
    largest.withinPerTxCeiling = largest.subRoutes === 1;
  }
  const routedUsd = round2(legs.reduce((s, l) => s + l.usd, 0));
  // The per-transaction check tests the plan's actual numbers: the largest
  // single sub-route across all legs must fit the ceiling. The old check
  // (legs.every(l => l.subRoutes >= 1)) was tautological — subRoutes is
  // max(1, ...) by construction, so it passed no matter what the split did.
  const largestSubRouteUsd = Math.max(...legs.map((l) => l.usd / l.subRoutes));
  const splitLegs = legs.filter((l) => l.subRoutes > 1).length;
  const checks = [
    {
      name: "Minimum funding",
      passed: totalUsd >= MIN_FUNDING_USD,
      detail: `Agent wallet funding $${totalUsd} vs listing minimum $${MIN_FUNDING_USD}.`,
    },
    {
      name: "24h ceiling",
      passed: routedUsd <= guardrails.max24hUsd,
      detail: `Planned routing $${routedUsd} vs 24h ceiling $${guardrails.max24hUsd}.`,
    },
    {
      name: "Per-transaction ceiling",
      passed: largestSubRouteUsd <= guardrails.maxPerTxUsd + 1e-9,
      detail:
        splitLegs > 0
          ? `${splitLegs} leg(s) split into sub-routes; largest single sub-route $${largestSubRouteUsd.toFixed(2)} vs $${guardrails.maxPerTxUsd} ceiling.`
          : `Every leg fits the $${guardrails.maxPerTxUsd} per-transaction ceiling (largest sub-route $${largestSubRouteUsd.toFixed(2)}).`,
    },
    {
      name: "Single-venue cap",
      passed: legs.every((l) => l.pct <= guardrails.maxSingleVenuePct),
      detail: `Largest venue share ${Math.max(...legs.map((l) => l.pct))}% vs ${guardrails.maxSingleVenuePct}% cap.`,
    },
    {
      name: "Reserve held",
      passed: reserveUsd >= guardrails.minReserveUsd,
      detail: `$${reserveUsd} held unallocated as reserve.`,
    },
  ];
  return {
    planId: `cap-${crypto.randomUUID()}`,
    mode,
    totalUsd,
    reserveUsd,
    deployableUsd,
    legs,
    guardrails,
    checks,
    allChecksPassed: checks.every((c) => c.passed),
    createdAt: new Date().toISOString(),
  };
}

/** Parse an operator-supplied guardrails override. Unknown keys are ignored;
 *  values must stay inside the hard bounds — an override can only tighten. */
export function parseGuardrailsOverride(body: unknown): Guardrails {
  const g = { ...DEFAULT_GUARDRAILS };
  if (!body || typeof body !== "object") return g;
  const o = body as Record<string, unknown>;
  if (typeof o.maxPerTxUsd === "number" && o.maxPerTxUsd > 0) {
    g.maxPerTxUsd = Math.min(o.maxPerTxUsd, DEFAULT_GUARDRAILS.maxPerTxUsd);
  }
  if (typeof o.max24hUsd === "number" && o.max24hUsd > 0) {
    g.max24hUsd = Math.min(o.max24hUsd, DEFAULT_GUARDRAILS.max24hUsd);
  }
  if (typeof o.maxSingleVenuePct === "number" && o.maxSingleVenuePct > 0) {
    g.maxSingleVenuePct = Math.min(o.maxSingleVenuePct, DEFAULT_GUARDRAILS.maxSingleVenuePct);
  }
  if (typeof o.minReserveUsd === "number" && o.minReserveUsd >= MIN_FUNDING_USD) {
    g.minReserveUsd = o.minReserveUsd;
  }
  return g;
}
