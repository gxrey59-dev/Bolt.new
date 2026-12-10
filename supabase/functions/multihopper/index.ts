// MultiHopper routed-payouts edge function.
//
// What it is: the Pit Lane cockpit's integration with MultiHopper's
// programmable Solana routing (Build & Route Challenge, Superteam Earn).
// The app plans routed multi-destination payouts (creator/treasury
// distributions) through MultiHopper and tracks the 0.25% integrator
// revenue and the $100,000 qualifying-volume bar.
//
// Flow: estimate -> create -> prepare (unsigned txs) -> the operator signs
// and broadcasts with their own wallet -> confirm-broadcast. The server
// holds no user keys and never signs. Creating a transfer only plans a
// route; nothing moves until the operator signs.
//
// Guards:
// - No API key configured -> live actions return 503 with setup steps;
//   estimate falls back to exact local percentage math (flat hop fees are
//   never guessed — the live estimate is authoritative).
// - Test keys (mh_test_*) hit devnet, where value is play money.
// - Live keys (mh_live_*) refuse `create` unless the MULTIHOPPER_LIVE_ENABLED
//   Supabase secret is exactly "true". Live routing is Popeye's call.
// - Kill-switch / trading pause is untouched: this function never trades.
// - Every created transfer is recorded in public.multihopper_routes.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import {
  CHALLENGE,
  SOL_MINT,
  amountRawToTokens,
  isSolanaAddress,
  localFeeEstimate,
  resolveEndpoint,
  validateRouteInput,
} from "./fees.ts";
import {
  buildClient,
  mhChains,
  mhConfirm,
  mhCreate,
  mhEstimate,
  mhGet,
  mhHopLibrary,
  mhPrepare,
  mhUsage,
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
  if (!operator) return json({ error: "This account is not authorized to use MultiHopper" }, 403);
  return null;
}

function readKey(): string | null {
  const key = Deno.env.get("MULTIHOPPER_API_KEY")?.trim() ?? "";
  return key.length > 0 ? key : null;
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
        "Live mainnet routing also needs the MULTIHOPPER_LIVE_ENABLED secret set to \"true\".",
      ],
    },
    503,
  );
}

function challengeFacts() {
  return {
    name: CHALLENGE.name,
    listingUrl: CHALLENGE.listingUrl,
    deadlineUtc: CHALLENGE.deadlineUtc,
    winnersByUtc: CHALLENGE.winnersByUtc,
    guaranteedPoolUsd: CHALLENGE.guaranteedPoolUsd,
    maxPoolUsd: CHALLENGE.maxPoolUsd,
    qualifyingVolumeUsd: CHALLENGE.qualifyingVolumeUsd,
    integratorShareBps: CHALLENGE.integratorShareBps,
    measurementWindow: CHALLENGE.measurementWindow,
    measurementWindowClosed: CHALLENGE.measurementWindowClosed,
  };
}

async function handleStatus() {
  const key = readKey();
  const endpoint = resolveEndpoint(key);
  const base = { configured: key !== null && endpoint !== null, mode: endpoint?.mode ?? "unconfigured", challenge: challengeFacts() };
  if (!key || !endpoint) return json({ ...base, usage: null, setup: notConfiguredSetup() });
  const client = buildClient(key)!;
  const [usage, chains] = await Promise.allSettled([mhUsage(client, key), mhChains(client, key)]);
  return json({
    ...base,
    usage: usage.status === "fulfilled" ? usage.value : null,
    usageError: usage.status === "rejected" ? String((usage.reason as Error)?.message ?? usage.reason) : null,
    chains: chains.status === "fulfilled" ? chains.value : null,
  });
}

function notConfiguredSetup(): string[] {
  return [
    "Register at https://business.multihopper.com/developers/ for an API key (Tier 1, first 500 developers).",
    "Add it as a Supabase secret named MULTIHOPPER_API_KEY (mh_test_* for devnet, mh_live_* for mainnet).",
    "Live mainnet routing also needs the MULTIHOPPER_LIVE_ENABLED secret set to \"true\".",
  ];
}

async function handleEstimate(req: Request) {
  const body = await readBody(req);
  const tokenMint = typeof body.tokenMint === "string" ? body.tokenMint : SOL_MINT;
  const amountRaw = typeof body.amountRaw === "string" ? body.amountRaw : "";
  const hops = typeof body.hops === "number" ? body.hops : 3;
  const destinationCount = typeof body.destinationCount === "number" ? body.destinationCount : 1;
  const arrivalSeconds = typeof body.arrivalSeconds === "number" ? body.arrivalSeconds : undefined;
  // Validate the estimate request the same way the API will (OpenAPI
  // EstimateFeeRequest): previously only amountRaw/hops were checked, so a
  // bad mint, a 0/negative destinationCount, or an out-of-range
  // arrivalSeconds sailed through to the live API (or silently priced
  // local math for a nonexistent mint).
  if (!isSolanaAddress(tokenMint)) {
    return json({ error: "tokenMint is not a Solana mint address." }, 400);
  }
  if (!/^[0-9]+$/.test(amountRaw) || BigInt(amountRaw) <= 0n || BigInt(amountRaw) > 18446744073709551615n) {
    return json({ error: "amountRaw must be a positive integer string (base units, u64)." }, 400);
  }
  if (!Number.isInteger(hops) || hops < 3 || hops > 10) {
    return json({ error: "hops must be an integer from 3 to 10." }, 400);
  }
  if (!Number.isInteger(destinationCount) || destinationCount < 1 || destinationCount > 20) {
    return json({ error: "destinationCount must be an integer from 1 to 20." }, 400);
  }
  if (arrivalSeconds !== undefined && (!Number.isInteger(arrivalSeconds) || arrivalSeconds < 60 || arrivalSeconds > 2592000)) {
    return json({ error: "arrivalSeconds must be between 60 and 2592000 (30 days)." }, 400);
  }
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (key && client) {
    try {
      const live = await mhEstimate(client, key, {
        tokenMint,
        amountRaw,
        hops,
        destinationCount,
        ...(arrivalSeconds !== undefined ? { arrivalSeconds } : {}),
      });
      return json({ source: "live", mode: client.endpoint.mode, estimate: live });
    } catch (cause) {
      if (cause instanceof MultihopperError) {
        return json({ error: cause.message, code: cause.code, source: "live" }, cause.status);
      }
      throw cause;
    }
  }
  return json({ source: "local", mode: "unconfigured", estimate: localFeeEstimate(amountRaw, hops) });
}

async function handleCreate(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  if (client.endpoint.mode === "live" && Deno.env.get("MULTIHOPPER_LIVE_ENABLED") !== "true") {
    return json(
      {
        error: "Live mainnet routing is locked. Set the MULTIHOPPER_LIVE_ENABLED Supabase secret to \"true\" to enable it.",
        mode: "live",
      },
      403,
    );
  }
  const body = await readBody(req);
  const tokenMint = typeof body.tokenMint === "string" ? body.tokenMint : SOL_MINT;
  const tokenDecimals = typeof body.tokenDecimals === "number" ? body.tokenDecimals : tokenMint === SOL_MINT ? 9 : 6;
  const amountRaw = typeof body.amountRaw === "string" ? body.amountRaw : "";
  const amountTokens =
    typeof body.amountTokens === "string" && body.amountTokens.length > 0
      ? body.amountTokens
      : /^[0-9]+$/.test(amountRaw)
        ? amountRawToTokens(amountRaw, tokenDecimals)
        : "";
  const route = {
    tokenMint,
    amountRaw,
    sourceOwner: typeof body.sourceOwner === "string" ? body.sourceOwner : "",
    ...(typeof body.recipientWallet === "string" ? { recipientWallet: body.recipientWallet } : {}),
    ...(Array.isArray(body.destinations) ? { destinations: body.destinations } : {}),
    hops: typeof body.hops === "number" ? body.hops : 3,
    ...(typeof body.arrivalSeconds === "number" ? { arrivalSeconds: body.arrivalSeconds } : {}),
    tokenDecimals,
  };
  const problem = validateRouteInput(route);
  if (problem) return json({ error: problem }, 400);
  if (!amountTokens) return json({ error: "amountTokens could not be derived from amountRaw." }, 400);
  const externalId =
    typeof body.externalId === "string" && body.externalId.length > 0
      ? body.externalId
      : `pitlane-${crypto.randomUUID()}`;
  // Idempotent on our own externalId: a retry returns the recorded row.
  const { data: existing } = await supabase
    .from("multihopper_routes")
    .select("*")
    .eq("external_id", externalId)
    .maybeSingle();
  if (existing) return json({ transfer: existing.live ?? null, route: existing, duplicate: true });
  let created: unknown;
  try {
    created = await mhCreate(
      client,
      key,
      {
        tokenMint,
        tokenSymbol: typeof body.tokenSymbol === "string" ? body.tokenSymbol : tokenMint === SOL_MINT ? "SOL" : undefined,
        tokenDecimals,
        amountRaw,
        amountTokens,
        sourceOwner: route.sourceOwner,
        ...(route.recipientWallet ? { recipientWallet: route.recipientWallet } : {}),
        ...(route.destinations ? { destinations: route.destinations } : {}),
        hops: route.hops,
        ...(route.arrivalSeconds !== undefined ? { arrivalSeconds: route.arrivalSeconds } : {}),
        externalId,
      },
      externalId,
    );
  } catch (cause) {
    if (cause instanceof MultihopperError) {
      return json({ error: cause.message, code: cause.code }, cause.status);
    }
    throw cause;
  }
  const createdObj = (created ?? {}) as Record<string, unknown>;
  const transferId = typeof createdObj.id === "number" ? createdObj.id : null;
  const { data: row, error: insertError } = await supabase
    .from("multihopper_routes")
    .insert({
      external_id: externalId,
      transfer_id: transferId,
      mode: client.endpoint.mode,
      token_mint: tokenMint,
      token_symbol: typeof createdObj.tokenSymbol === "string" ? createdObj.tokenSymbol : null,
      amount_raw: amountRaw,
      amount_tokens: amountTokens,
      source_owner: route.sourceOwner,
      recipient_wallet: route.recipientWallet ?? null,
      destinations: route.destinations ?? null,
      hops: route.hops,
      arrival_seconds: route.arrivalSeconds ?? null,
      status: typeof createdObj.status === "string" ? createdObj.status : "created",
      live: created,
    })
    .select("*")
    .single();
  if (insertError) return json({ error: `Transfer created upstream but the record could not be saved: ${insertError.message}`, transfer: created }, 502);
  return json({ transfer: created, route: row }, 201);
}

async function handlePrepare(req: Request) {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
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
    await supabase.from("multihopper_routes").update({ status: "confirmed", updated_at: new Date().toISOString() }).eq("transfer_id", transferId);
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
    const status = (transfer as Record<string, unknown> | null)?.status;
    if (typeof status === "string") {
      await supabase
        .from("multihopper_routes")
        .update({ status, live: transfer, updated_at: new Date().toISOString(), ...(status === "completed" ? { completed_at: new Date().toISOString() } : {}) })
        .eq("transfer_id", transferId);
    }
    return json({ transferId, transfer });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

async function handleList() {
  const { data, error } = await supabase
    .from("multihopper_routes")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return json({ error: error.message }, 502);
  return json({ routes: data ?? [] });
}

async function handleUsage() {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  try {
    const usage = await mhUsage(client, key);
    return json({ mode: client.endpoint.mode, usage });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

async function handleChains() {
  const key = readKey();
  const client = key ? buildClient(key) : null;
  if (!key || !client) return notConfigured();
  try {
    // Partial results, not all-or-nothing: previously one failing call
    // (usually the hop library) took the chains list down with it.
    const [chains, hopLibrary] = await Promise.allSettled([mhChains(client, key), mhHopLibrary(client, key)]);
    return json({
      mode: client.endpoint.mode,
      chains: chains.status === "fulfilled" ? chains.value : null,
      chainsError: chains.status === "rejected" ? String((chains.reason as Error)?.message ?? chains.reason) : null,
      hopLibrary: hopLibrary.status === "fulfilled" ? hopLibrary.value : null,
      hopLibraryError: hopLibrary.status === "rejected" ? String((hopLibrary.reason as Error)?.message ?? hopLibrary.reason) : null,
    });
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
      case "estimate":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleEstimate(req);
      case "chains":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleChains();
      case "create":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleCreate(req);
      case "prepare":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handlePrepare(req);
      case "confirm":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleConfirm(req);
      case "get":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleGet(req);
      case "list":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleList();
      case "usage":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleUsage();
      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
