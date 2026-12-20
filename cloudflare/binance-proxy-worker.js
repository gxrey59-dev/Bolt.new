/**
 * Binance API Proxy — Cloudflare Worker
 *
 * Forwards authenticated requests to Binance.US, preserving the HMAC
 * signature and X-MBX-APIKEY header the caller already computed.
 *
 * Deploy:
 *   1. npm create cloudflare@latest binance-proxy
 *   2. Copy this file as the worker entry (src/index.js)
 *   3. npx wrangler deploy
 *   4. Set the output URL as BINANCE_PROXY_URL in your Supabase edge function secrets
 *
 * Security:
 *   - Set PROXY_SECRET as a worker secret (npx wrangler secret put PROXY_SECRET).
 *     Without it the worker fails closed and relays nothing — it must not act as
 *     an open relay for signed Binance.US calls.
 *   - Only /api/ and /sapi/ paths are forwarded.
 *   - Read-only: only GET is forwarded. POST/PUT/DELETE (orders, cancels,
 *     withdrawals) are rejected with 405.
 */

const BINANCE_BASE = "https://api.binance.us";

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "X-MBX-APIKEY, X-Proxy-Secret",
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 200, headers: corsHeaders });
    }

    // Read-only by policy (Dec 2026): the exchange moved to Coinbase and Binance
    // may be read but never used to move money. Binance.US orders, cancels and
    // withdrawals are POST/DELETE requests, so only GET is ever forwarded.
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Binance proxy is read-only; only GET is allowed" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Allow": "GET, OPTIONS" },
      });
    }

    // Shared-secret guard, required. Fail closed: a worker deployed without a
    // secret must never relay signed requests for whoever finds the URL.
    if (!env.PROXY_SECRET) {
      return new Response(JSON.stringify({ error: "Proxy not configured" }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const provided = request.headers.get("X-Proxy-Secret") ?? "";
    if (!timingSafeEqual(provided, env.PROXY_SECRET)) {
      return new Response(JSON.stringify({ error: "Unauthorized proxy request" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const url = new URL(request.url);
    // Only forward signed-market-data and signed-account paths. Anything else
    // (health checks, arbitrary origins) never reaches Binance through here.
    if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/sapi/")) {
      return new Response(JSON.stringify({ error: "Path not allowed" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const binanceUrl = `${BINANCE_BASE}${url.pathname}${url.search}`;

    // Forward only the essential headers — don't add browser UA or Content-Type
    // for GET requests, as CloudFront may block bot-like patterns
    const headers = new Headers();
    const apiKey = request.headers.get("X-MBX-APIKEY");
    if (apiKey) headers.set("X-MBX-APIKEY", apiKey);

    // Use a minimal, non-browser User-Agent to avoid CloudFront bot detection
    headers.set("User-Agent", "BinanceUS-API-Client/1.0");

    try {
      const res = await fetch(binanceUrl, { method: "GET", headers });

      const body = await res.text();
      return new Response(body, {
        status: res.status,
        headers: {
          ...corsHeaders,
          "Content-Type": res.headers.get("Content-Type") ?? "application/json",
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: `Proxy fetch failed: ${err.message}` }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  },
};
