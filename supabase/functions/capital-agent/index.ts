// Capital Agent edge function — OOBE Protocol / Steve Capital challenge.
//
// What it is: Pit Lane's autonomous capital agent for Solana. It plans
// allocations across the venues Steve Capital exposes (Jupiter, Kamino,
// Orca, Raydium, Meteora), enforces risk guardrails (per-transaction and
// 24h USD ceilings, single-venue cap, minimum reserve), and plans routes
// through the existing MultiHopper integration
// (supabase/functions/multihopper/* — same estimate -> create -> prepare ->
// sign -> confirm-broadcast contract, same x-api-key auth, same devnet /
// mainnet endpoint resolution).
//
// Guards — read before enabling anything live:
// - TEST / SIMULATION BY DEFAULT. Plans and estimates move nothing. A plan
//   is arithmetic; an estimate is a quote.
// - The server never signs. Prepared route bundles must be signed by the
//   operator's own wallet and broadcast by the operator, exactly like the
//   multihopper function. There is no server-side key, no auto-execution,
//   no cron, no background loop.
// - Live mainnet routing is double-locked: it refuses `create-routes`,
//   `prepare` and `confirm` unless BOTH the CAPITAL_AGENT_LIVE_ENABLED
//   Supabase secret AND the MULTIHOPPER_LIVE_ENABLED secret are exactly
//   "true", and unless the caller passes { "confirmLive": true }.
// - Nothing here deploys the agent on Steve Capital, funds the agent wallet,
//   or earns Arena XP. Those are Popeye-only steps at
//   https://steve.oobeprotocol.ai/ (see README.md). This function is the
//   agent's planning + routing brain; Steve Capital is where the agent lives.
// - Kill-switch / trading pause is untouched: this function never trades.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import {
  buildAllocationPlan,
  DEFAULT_GUARDRAILS,
  LISTING_URL,
  MIN_FUNDING_USD,
  parseGuardrailsOverride,
  STEVE_CAPITAL_URL,
  validatePlanInput,
  VENUES,
  type AllocationInput,
  type AllocationPlan,
} from "./guardrails.ts";
import { isSolanaAddress, USDC_MINT } from "./fees.ts";
import {
  buildClient,
  mhConfirm,
  mhCreate,
  mhEstimate,
  mhGet,
  mhPrepare,
  MultihopperError,
} from "./multihopper.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function requireOperator(req: Request): Promise<Response | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return json({ error: "Operator sign-in required" }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Operator sign-in required" }, 401);
  const { data: operator, error } = await supabase
    .from("app_operators")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (error) throw new Error(`Operator check failed: ${error.message}`);
  if (!operator) return json({ error: "This account is not authorized to use the Capital Agent" }, 403);
  return null;
}

function readKey(): string | null {
  const key = Deno.env.get("MULTIHOPPER_API_KEY")?.trim() ?? "";
  return key.length > 0 ? key : null;
}

function liveEnabled(): boolean {
  return (
    Deno.env.get("CAPITAL_AGENT_LIVE_ENABLED") === "true" &&
    Deno.env.get("MULTIHOPPER_LIVE_ENABLED") === "true"
  );
}

function mode(): "simulation" | "live" {
  return liveEnabled() ? "live" : "simulation";
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function notConfigured() {
  return json(
    {
      error: "MultiHopper is not configured",
      configured: false,
      setup: [
        "Register at https://business.multihopper.com/developers/ for an API key (Tier 1, first 500 developers).",
        "Add it as a Supabase secret named MULTIHOPPER_API_KEY (mh_test_* for devnet, mh_live_* for mainnet).",
        "Live mainnet routing also needs CAPITAL_AGENT_LIVE_ENABLED and MULTIHOPPER_LIVE_ENABLED secrets set to \"true\".",
      ],
    },
    503,
  );
}

/** Best-effort persistence. The plans table is created by the migration in
 *  README.md; until it exists, plans still work — they just are not stored. */
async function recordPlan(plan: AllocationPlan): Promise<{ persisted: boolean; error?: string }> {
  const { error } = await supabase.from("capital_agent_plans").insert({
    plan_id: plan.planId,
    mode: plan.mode,
    total_usd: plan.totalUsd,
    reserve_usd: plan.reserveUsd,
    deployable_usd: plan.deployableUsd,
    legs: plan.legs,
    guardrails: plan.guardrails,
    checks: plan.checks,
  });
  if (error) return { persisted: false, error: error.message };
  return { persisted: true };
}

async function handleStatus() {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  return json({
    mode: mode(),
    configured: client !== null,
    multihopperMode: client?.endpoint.mode ?? "unconfigured",
    liveEnabled: liveEnabled(),
    listingUrl: LISTING_URL,
    steveCapitalUrl: STEVE_CAPITAL_URL,
    minFundingUsd: MIN_FUNDING_USD,
    venues: VENUES,
    guardrails: DEFAULT_GUARDRAILS,
    note: mode() === "simulation"
      ? "Simulation mode: plans and estimates only. Nothing is executed, nothing is signed."
      : "LIVE mode is enabled by secrets. Every live route still needs the operator's wallet signature.",
  });
}

async function handlePlan(req: Request) {
  const body = await readBody(req);
  const totalUsd = typeof body.totalUsd === "number" ? body.totalUsd : NaN;
  const allocations = body.allocations as AllocationInput[];
  const guardrails = parseGuardrailsOverride(body.guardrails);
  const problem = validatePlanInput(totalUsd, allocations, guardrails);
  if (problem) return json({ error: problem }, 400);
  const plan = buildAllocationPlan(totalUsd, allocations, guardrails, mode());
  const stored = await recordPlan(plan);
  // A plan that fails a guardrail check (e.g. the 24h ceiling) is still
  // returned so the operator can see what failed — but as a 422, not a
  // 201, so no caller can mistake it for an executable plan.
  if (!plan.allChecksPassed) {
    const failed = plan.checks.filter((c) => !c.passed).map((c) => c.name).join(", ");
    return json(
      { error: `Plan violates guardrail(s): ${failed}.`, plan, persisted: stored.persisted, ...(stored.error ? { persistError: stored.error } : {}) },
      422,
    );
  }
  return json({ plan, persisted: stored.persisted, ...(stored.error ? { persistError: stored.error } : {}) }, 201);
}

async function handleList() {
  const { data, error } = await supabase
    .from("capital_agent_plans")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return json({ plans: [], persisted: false, persistError: error.message });
  return json({ plans: data ?? [], persisted: true });
}

/** Validate the legs of a client-supplied plan before quoting or creating
 *  routes from it. The plan object comes from the caller, so its legs are
 *  untrusted input — a NaN, negative, or unknown-venue leg used to sail
 *  through and produce a "NaN" amountRaw for the live API. */
function validatePlanLegs(plan: AllocationPlan | undefined): string | null {
  if (!plan || !Array.isArray(plan.legs) || plan.legs.length === 0) {
    return "plan (from the plan action) is required.";
  }
  for (const leg of plan.legs) {
    if (!VENUES.includes(leg.venue as (typeof VENUES)[number])) {
      return `Unknown venue "${leg.venue}" in plan leg.`;
    }
    if (typeof leg.usd !== "number" || !Number.isFinite(leg.usd) || leg.usd <= 0) {
      return `Plan leg "${leg.venue}" has an invalid usd amount.`;
    }
  }
  return null;
}

/** Turn a plan's legs into MultiHopper estimate requests. A leg is routed in
 *  USDC from the agent wallet; the venue is recorded as the route's purpose
 *  (externalId), not as an on-chain hop — MultiHopper routes the value, the
 *  venue leg is executed by the Steve Capital agent at the destination. */
async function handleEstimateRoutes(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  const body = await readBody(req);
  const plan = body.plan as AllocationPlan | undefined;
  const sourceOwner = typeof body.sourceOwner === "string" ? body.sourceOwner : "";
  const legProblem = validatePlanLegs(plan);
  if (legProblem) return json({ error: legProblem }, 400);
  if (!isSolanaAddress(sourceOwner)) {
    return json({ error: "sourceOwner must be the agent wallet address." }, 400);
  }
  // Estimates are quotes only — safe in both modes. Amounts are USD here;
  // the live estimate prices the USDC amount in base units (6 decimals).
  // Legs are independent quotes, so they run concurrently instead of
  // sequentially (was N × upstream latency, up to 5 × 15s timeout).
  const results = await Promise.all(
    plan!.legs.map(async (leg) => {
      const amountRaw = String(Math.round(leg.usd * 1_000_000));
      try {
        const estimate = await mhEstimate(client, key, {
          tokenMint: USDC_MINT,
          amountRaw,
          hops: 3,
          destinationCount: 1,
        });
        return { venue: leg.venue, usd: leg.usd, source: "live", estimate };
      } catch (cause) {
        if (cause instanceof MultihopperError) {
          return { venue: leg.venue, usd: leg.usd, source: "live", error: cause.message, code: cause.code };
        }
        throw cause;
      }
    }),
  );
  return json({ mode: client.endpoint.mode, planId: plan!.planId, legs: results });
}

async function handleCreateRoutes(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  if (client.endpoint.mode === "live" && !liveEnabled()) {
    return json(
      { error: "Live mainnet routing is locked. Set CAPITAL_AGENT_LIVE_ENABLED and MULTIHOPPER_LIVE_ENABLED to \"true\" and pass confirmLive: true.", mode: "live" },
      403,
    );
  }
  const body = await readBody(req);
  if (client.endpoint.mode === "live" && body.confirmLive !== true) {
    return json({ error: "Live routing requires { confirmLive: true } in the request body." }, 403);
  }
  const plan = body.plan as AllocationPlan | undefined;
  const sourceOwner = typeof body.sourceOwner === "string" ? body.sourceOwner : "";
  const recipientWallet = typeof body.recipientWallet === "string" ? body.recipientWallet : "";
  const legProblem = validatePlanLegs(plan);
  if (legProblem) return json({ error: legProblem }, 400);
  if (!isSolanaAddress(sourceOwner)) return json({ error: "sourceOwner must be the agent wallet address." }, 400);
  if (!isSolanaAddress(recipientWallet)) return json({ error: "recipientWallet must be a Solana wallet address." }, 400);
  // Creates stay sequential (unlike estimates): each one has a side effect
  // upstream, and per-leg errors are reported in order.
  const created: unknown[] = [];
  for (const leg of plan!.legs) {
    const amountRaw = String(Math.round(leg.usd * 1_000_000));
    const externalId = `${plan!.planId}-${leg.venue}`;
    try {
      const transfer = await mhCreate(
        client,
        key,
        {
          tokenMint: USDC_MINT,
          tokenSymbol: "USDC",
          tokenDecimals: 6,
          amountRaw,
          amountTokens: leg.usd.toFixed(2),
          sourceOwner,
          recipientWallet,
          hops: 3,
          externalId,
        },
        externalId,
      );
      created.push({ venue: leg.venue, usd: leg.usd, transfer });
    } catch (cause) {
      if (cause instanceof MultihopperError) {
        created.push({ venue: leg.venue, usd: leg.usd, error: cause.message, code: cause.code });
      } else throw cause;
    }
  }
  return json(
    {
      planId: plan!.planId,
      mode: client.endpoint.mode,
      routes: created,
      note: "Routes are created (planned) only. Nothing moves until the operator signs the prepare bundle with their own wallet and confirms.",
    },
    201,
  );
}

async function handlePrepare(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  if (client.endpoint.mode === "live" && !liveEnabled()) {
    return json({ error: "Live mainnet routing is locked.", mode: "live" }, 403);
  }
  const body = await readBody(req);
  const transferId = Number(body.transferId);
  if (!Number.isInteger(transferId) || transferId <= 0) {
    return json({ error: "transferId must be a positive integer." }, 400);
  }
  try {
    const bundle = await mhPrepare(client, key, transferId);
    return json({ transferId, bundle, note: "Sign each transaction with the source wallet and broadcast in order, then call confirm. This server never signs." });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

async function handleConfirm(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  if (client.endpoint.mode === "live" && !liveEnabled()) {
    return json({ error: "Live mainnet routing is locked.", mode: "live" }, 403);
  }
  const body = await readBody(req);
  const transferId = Number(body.transferId);
  if (!Number.isInteger(transferId) || transferId <= 0) {
    return json({ error: "transferId must be a positive integer." }, 400);
  }
  const signatures = (body.signatures ?? {}) as Record<string, unknown>;
  if (!Array.isArray(signatures.routeInitSignatures) || signatures.routeInitSignatures.length === 0) {
    return json({ error: "signatures.routeInitSignatures (array) is required." }, 400);
  }
  try {
    const result = await mhConfirm(client, key, transferId, signatures);
    return json({ transferId, result });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

async function handleGet(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  const transferId = Number(new URL(req.url).searchParams.get("transferId"));
  if (!Number.isInteger(transferId) || transferId <= 0) {
    return json({ error: "transferId must be a positive integer." }, 400);
  }
  try {
    const transfer = await mhGet(client, key, transferId);
    return json({ transferId, transfer });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const denied = await requireOperator(req);
    if (denied) return denied;
    const action = new URL(req.url).searchParams.get("action") ?? "status";
    switch (action) {
      case "status":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleStatus();
      case "plan":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handlePlan(req);
      case "list":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleList();
      case "estimate-routes":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleEstimateRoutes(req);
      case "create-routes":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleCreateRoutes(req);
      case "prepare":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handlePrepare(req);
      case "confirm":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleConfirm(req);
      case "get":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleGet(req);
      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
