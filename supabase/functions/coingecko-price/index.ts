// CoinGecko execution-quality price check.
//
// What it is: the Long Tail hackathon (CoinGecko x Superteam, Trading &
// Financial Markets track) requires CoinGecko data to be *core* to the
// product. This function makes it core to routed payouts: every MultiHopper
// route estimate can be checked against the CoinGecko mid price, so the
// operator sees the routed USD value, the fee in USD, and whether the fee
// is exactly the 0.5% it should be — an execution-quality check, the track's
// own suggested idea.
//
// It uses CoinGecko's free public API (no key needed; the free Analyst plan
// key from the Long Tail form raises the rate limit). Reads only — no trades,
// no funds, no keys. Operator-gated like the other cockpit functions.
//
// Guards:
// - Free tier is rate-limited (~5-15 calls/min without a key): on-demand
//   only, one call per check, no polling, no background refresh.
// - CoinGecko is the price authority here; if it is unreachable the check
//   fails loudly instead of inventing a price.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { checkRoute, COINGECKO_ID_FOR_TOKEN, COINGECKO_IDS } from "./pricecheck.ts";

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
  if (!operator) return json({ error: "This account is not authorized to use the price check" }, 403);
  return null;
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

interface CoinGeckoPriceMap {
  [id: string]: { usd?: number };
}

async function fetchPrices(ids: string[]): Promise<{ prices: CoinGeckoPriceMap; fetchedAt: string }> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids.join(","))}&vs_currencies=usd`;
  // Timeout: previously a hung CoinGecko call hung the whole function.
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (res.status === 429) {
    throw new Error("CoinGecko rate limit hit (free tier) — wait a minute and retry.");
  }
  if (!res.ok) {
    throw new Error(`CoinGecko returned HTTP ${res.status}`);
  }
  const prices = (await res.json()) as CoinGeckoPriceMap;
  return { prices, fetchedAt: new Date().toISOString() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const gate = await requireOperator(req);
    if (gate) return gate;
    const url = new URL(req.url);
    const action = url.searchParams.get("action") ?? "price";
    const body = req.method === "POST" ? await readBody(req) : {};

    if (action === "price") {
      const { prices, fetchedAt } = await fetchPrices([...COINGECKO_IDS]);
      return json({ source: "coingecko", freeTier: true, prices, fetchedAt });
    }

    if (action === "route-check") {
      const token = String(body.token ?? "SOL").toUpperCase();
      const id = COINGECKO_ID_FOR_TOKEN[token];
      if (!id) return json({ error: `Unsupported token for price check: ${token}` }, 400);
      const amount = Number(body.amount);
      const fee = Number(body.fee);
      const received = Number(body.received);
      // Validate BEFORE spending a rate-limited CoinGecko call: previously
      // a negative amount (or fee > amount) fetched the price first and
      // then failed with a 500 from checkRoute's throw.
      if (![amount, fee, received].every((n) => Number.isFinite(n))) {
        return json({ error: "amount, fee and received must be numbers" }, 400);
      }
      if (amount <= 0) return json({ error: "amount must be a positive number" }, 400);
      if (fee < 0) return json({ error: "fee must be a non-negative number" }, 400);
      if (received < 0) return json({ error: "received must be a non-negative number" }, 400);
      if (fee > amount) return json({ error: "fee cannot exceed amount" }, 400);
      if (received > amount) return json({ error: "received cannot exceed amount" }, 400);
      const { prices, fetchedAt } = await fetchPrices([id]);
      const midUsd = prices[id]?.usd;
      if (typeof midUsd !== "number" || midUsd <= 0) {
        return json({ error: `CoinGecko returned no USD price for ${id}` }, 502);
      }
      const check = checkRoute({ token: token as "SOL" | "USDC", amount, fee, received, midUsd });
      return json({ source: "coingecko", coingeckoId: id, midUsd, fetchedAt, check });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Price check failed" }, 500);
  }
});
