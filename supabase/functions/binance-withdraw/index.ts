import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const BINANCE_BASE = "https://api.binance.us";
const BINANCE_API_KEY = Deno.env.get("BINANCE_API_KEY_3")?.trim() ?? "";
const BINANCE_SECRET_KEY = Deno.env.get("BINANCE_SECRET_KEY_3")?.trim() ?? "";

function clientIp(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (!fwd) return null;
  return fwd.split(",")[0].trim() || null;
}

function logIntruder(req: Request, route: string, reason: string, detail?: string): void {
  const ip = clientIp(req);
  void supabase.from("intruder_events").insert({
    function_name: "binance-withdraw",
    route,
    method: req.method,
    client_ip: ip,
    reason,
    detail: detail ?? null,
  }).then(
    () => {},
    (err) => console.error("intruder_events insert failed:", err?.message ?? err),
  );
}

async function requireOperator(req: Request, route: string): Promise<Response | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };
  if (!token) {
    logIntruder(req, route, "no_token", "Missing Authorization header");
    return new Response(JSON.stringify({ error: "Operator sign-in required" }), { status: 401, headers: jsonHeaders });
  }
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) {
    logIntruder(req, route, "invalid_token", "Token rejected by auth");
    return new Response(JSON.stringify({ error: "Operator sign-in required" }), { status: 401, headers: jsonHeaders });
  }
  const { data: operator, error: opError } = await supabase
    .from("app_operators")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (opError) throw new Error(`Operator check failed: ${opError.message}`);
  if (!operator) {
    logIntruder(req, route, "not_operator", `Signed-in user ${userData.user.id} is not an operator`);
    return new Response(JSON.stringify({ error: "This account is not authorized for withdrawals" }), { status: 403, headers: jsonHeaders });
  }
  return null;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function requireHarvestCaller(req: Request): Promise<Response | null> {
  const provided = req.headers.get("x-cron-secret") ?? "";
  const { data, error } = await supabase
    .from("internal_secrets")
    .select("value")
    .eq("name", "harvest_cron")
    .maybeSingle();
  if (error) throw new Error(`Harvest secret check failed: ${error.message}`);
  if (!data || provided.length === 0 || !timingSafeEqual(provided, data.value)) {
    logIntruder(req, "harvest", "bad_cron_secret", "x-cron-secret failed timing-safe comparison");
    return new Response(JSON.stringify({ error: "Unauthorized harvest request" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  return null;
}

async function hmacSha256(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ─── Signed Binance.US API Call (multi-path) ───────────────────────

async function binanceSignedCall(
  path: string,
  params: Record<string, string>,
  method: "GET" | "POST" = "GET",
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | unknown[]; raw: string; endpoint: string }> {
  if (!BINANCE_API_KEY || !BINANCE_SECRET_KEY) {
    return { ok: false, status: 0, data: {}, raw: "Binance API credentials not configured", endpoint: "none" };
  }

  const timestamp = Date.now().toString();
  const allParams = { ...params, timestamp };
  const queryString = Object.entries(allParams)
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const signature = await hmacSha256(BINANCE_SECRET_KEY, queryString);

  let fullBinanceUrl: string;
  let postBody: string | null = null;

  if (method === "POST") {
    postBody = `${queryString}&signature=${signature}`;
    fullBinanceUrl = `${BINANCE_BASE}${path}`;
  } else {
    fullBinanceUrl = `${BINANCE_BASE}${path}?${queryString}&signature=${signature}`;
  }

  // Attempt 1: Postgres http extension via RPC
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc("binance_http_call", {
      p_url: fullBinanceUrl,
      p_api_key: BINANCE_API_KEY,
      p_method: method,
      p_body: postBody,
    });
    if (!rpcError && rpcData) {
      const result = rpcData as { status_code: number; content: string; error: string | null };
      if (result.status_code > 0 && !result.content?.includes("IPv6 not supported")) {
        let data: Record<string, unknown> | unknown[] = {};
        try { data = JSON.parse(result.content); } catch { /* not json */ }
        return {
          ok: result.status_code >= 200 && result.status_code < 300,
          status: result.status_code,
          data,
          raw: result.content,
          endpoint: "pg-http",
        };
      }
    }
  } catch { /* fall through */ }

  // Attempt 2: Cloudflare Worker proxy
  const proxyUrl = Deno.env.get("BINANCE_PROXY_URL");
  // The proxy secret lives in the internal_secrets table (same place as the
  // trading cron secret) so the operator can rotate it without redeploying.
  const { data: proxySecretRow } = await supabase
    .from("internal_secrets")
    .select("value")
    .eq("name", "proxy_secret")
    .maybeSingle();
  const proxySecret = proxySecretRow?.value ?? Deno.env.get("PROXY_SECRET") ?? "";
  if (proxyUrl) {
    try {
      const headers: Record<string, string> = { "X-MBX-APIKEY": BINANCE_API_KEY };
      if (proxySecret) headers["X-Proxy-Secret"] = proxySecret;
      if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
      const proxyFullUrl = `${proxyUrl.replace(/\/$/, "")}${path}${method === "GET" ? `?${queryString}&signature=${signature}` : ""}`;
      const fetchOptions: RequestInit = { method, headers };
      if (postBody) fetchOptions.body = postBody;
      const res = await fetch(proxyFullUrl, fetchOptions);
      const rawBody = await res.text();
      if (res.status === 403 && rawBody.includes("CloudFront")) throw new Error("Proxy not deployed");
      let data: Record<string, unknown> | unknown[] = {};
      try { data = JSON.parse(rawBody); } catch { /* not json */ }
      return { ok: res.ok, status: res.status, data, raw: rawBody, endpoint: "cf-proxy" };
    } catch { /* fall through */ }
  }

  // Attempt 3: Direct fetch
  try {
    const headers: Record<string, string> = { "X-MBX-APIKEY": BINANCE_API_KEY };
    if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
    const fetchOptions: RequestInit = { method, headers };
    if (postBody) fetchOptions.body = postBody;
    const res = await fetch(fullBinanceUrl, fetchOptions);
    const rawBody = await res.text();
    let data: Record<string, unknown> | unknown[] = {};
    try { data = JSON.parse(rawBody); } catch { /* not json */ }
    return { ok: res.ok, status: res.status, data, raw: rawBody, endpoint: "direct" };
  } catch (err) {
    return { ok: false, status: 0, data: {}, raw: (err as Error).message, endpoint: "direct" };
  }
}

// ─── Symbol filters cache ──────────────────────────────────────────

let symbolFiltersCache: Map<string, { minQty: number; stepSize: number; minNotional: number }> | null = null;
let filtersCacheTime = 0;

async function getSymbolFilters(): Promise<Map<string, { minQty: number; stepSize: number; minNotional: number }>> {
  if (symbolFiltersCache && Date.now() - filtersCacheTime < 10 * 60 * 1000) return symbolFiltersCache;
  try {
    const res = await fetch(`${BINANCE_BASE}/api/v3/exchangeInfo`);
    const data = await res.json();
    const map = new Map<string, { minQty: number; stepSize: number; minNotional: number }>();
    for (const s of data.symbols ?? []) {
      const filters: Record<string, string> = {};
      for (const f of s.filters ?? []) {
        if (f.filterType === "LOT_SIZE") { filters.minQty = f.minQty; filters.stepSize = f.stepSize; }
        if (f.filterType === "MIN_NOTIONAL") { filters.minNotional = f.minNotional; }
      }
      map.set(s.symbol, {
        minQty: parseFloat(filters.minQty ?? "0"),
        stepSize: parseFloat(filters.stepSize ?? "0"),
        minNotional: parseFloat(filters.minNotional ?? "0"),
      });
    }
    symbolFiltersCache = map;
    filtersCacheTime = Date.now();
    return map;
  } catch {
    return symbolFiltersCache ?? new Map();
  }
}

function roundToStep(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.floor(value / step) * step;
}

// ─── Get all non-USDT balances ──────────────────────────────────────

async function getNonUsdtBalances(): Promise<{ coin: string; free: number }[]> {
  const result = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
  if (!result.ok) return [];
  const coins = result.data as Array<{ coin: string; free: string; locked: string }>;
  return coins
    .filter((c) => c.coin !== "USDT" && parseFloat(c.free) > 0)
    .map((c) => ({ coin: c.coin, free: parseFloat(c.free) }));
}

async function getUsdtBalance(): Promise<number> {
  const result = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
  if (!result.ok) return 0;
  const coins = result.data as Array<{ coin: string; free: string }>;
  const usdt = coins.find((c) => c.coin === "USDT");
  return usdt ? parseFloat(usdt.free) : 0;
}

async function getUsdtWithdrawRules(network: string): Promise<{ withdrawMin: number; withdrawFee: number; withdrawEnable: boolean } | null> {
  const result = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
  if (!result.ok || !Array.isArray(result.data)) return null;
  const coins = result.data as Array<{ coin: string; networkList?: Array<{ network: string; withdrawEnable: boolean; withdrawFee: string; withdrawMin: string }> }>;
  const net = coins.find((c) => c.coin === "USDT")?.networkList?.find((n) => n.network === network);
  if (!net) return null;
  return { withdrawMin: parseFloat(net.withdrawMin) || 0, withdrawFee: parseFloat(net.withdrawFee) || 0, withdrawEnable: net.withdrawEnable };
}

// ─── Place spot sell order ──────────────────────────────────────────

async function spotSell(coin: string, quantity: number): Promise<{ orderId: string | null; error: string | null; proceeds: number }> {
  const symbol = `${coin}USDT`;
  const filters = await getSymbolFilters();
  const f = filters.get(symbol);
  if (!f) return { orderId: null, error: `No trading pair ${symbol}`, proceeds: 0 };

  const qty = roundToStep(quantity, f.stepSize);
  if (qty < f.minQty) return { orderId: null, error: `Quantity ${qty} below min ${f.minQty} for ${symbol}`, proceeds: 0 };

  let decimals = 6;
  if (f.stepSize > 0) {
    const stepStr = f.stepSize.toString();
    const dotIdx = stepStr.indexOf(".");
    decimals = dotIdx >= 0 ? stepStr.length - dotIdx - 1 : 0;
    while (decimals > 0 && stepStr[stepStr.length - 1] === "0") decimals--;
  }

  const params: Record<string, string> = {
    symbol,
    side: "SELL",
    type: "MARKET",
    quantity: qty.toFixed(decimals),
    recvWindow: "10000",
    timestamp: Date.now().toString(),
  };
  const queryString = Object.entries(params).map(([k, v]) => `${k}=${v}`).join("&");
  const signature = await hmacSha256(BINANCE_SECRET_KEY, queryString);

  // Try via pg-http first, then direct
  const fullUrl = `${BINANCE_BASE}/api/v3/order`;
  const postBody = `${queryString}&signature=${signature}`;

  // pg-http
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc("binance_http_call", {
      p_url: fullUrl,
      p_api_key: BINANCE_API_KEY,
      p_method: "POST",
      p_body: postBody,
    });
    if (!rpcError && rpcData) {
      const result = rpcData as { status_code: number; content: string };
      if (result.status_code >= 200 && result.status_code < 300) {
        const order = JSON.parse(result.content);
        return { orderId: String(order.orderId), error: null, proceeds: Number(order.cummulativeQuoteQty ?? 0) };
      }
      const errBody = JSON.parse(result.content);
      return { orderId: null, error: (errBody.msg as string) ?? `Order failed (${result.status_code})`, proceeds: 0 };
    }
  } catch { /* fall through */ }

  // Direct
  try {
    const res = await fetch(fullUrl, {
      method: "POST",
      headers: { "X-MBX-APIKEY": BINANCE_API_KEY, "Content-Type": "application/x-www-form-urlencoded" },
      body: postBody,
    });
    const raw = await res.text();
    if (res.ok) {
      const order = JSON.parse(raw);
      return { orderId: String(order.orderId), error: null, proceeds: Number(order.cummulativeQuoteQty ?? 0) };
    }
    const errBody = JSON.parse(raw);
    return { orderId: null, error: (errBody.msg as string) ?? `Order failed (${res.status})`, proceeds: 0 };
  } catch (err) {
    return { orderId: null, error: (err as Error).message, proceeds: 0 };
  }
}

// ─── Submit USDT withdrawal to an external wallet ──────────────────

async function submitUsdtWithdrawal(
  destAddress: string,
  destNetwork: string,
  transferAmount: number,
  usdtBalance: number,
): Promise<Response> {
  const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };
  const allowedDestination = await supabase.rpc("rise_is_owner_evm_destination", { p_address: destAddress });
  if (allowedDestination.error || allowedDestination.data !== true) {
    return new Response(JSON.stringify({
      success: false,
      error: allowedDestination.error ? "Owner treasury allowlist unavailable." : "Withdrawal destination is not an approved owner wallet.",
    }), { status: allowedDestination.error ? 503 : 403, headers: jsonHeaders });
  }
  const withdrawParams: Record<string, string> = {
    coin: "USDT",
    network: destNetwork,
    address: destAddress,
    amount: transferAmount.toFixed(8),
    recvWindow: "10000",
    timestamp: Date.now().toString(),
  };

  const result = await binanceSignedCall("/sapi/v1/capital/withdraw/apply", withdrawParams, "POST");

  if (!result.ok) {
    const errMsg = (result.data as Record<string, string>)?.msg ?? result.raw.slice(0, 300);
    await supabase.from("audit_log").insert({
      event_type: "withdrawal_failed",
      entity_type: "withdrawals",
      entity_id: "manual",
      message: `Withdrawal FAILED: ${transferAmount} USDT to ${destAddress.slice(0, 10)}... via ${destNetwork} — ${errMsg}`,
      metadata: { address: destAddress, network: destNetwork, amount: transferAmount, error: errMsg, status: result.status },
    });
    return new Response(JSON.stringify({
      success: false,
      error: errMsg,
      status: result.status,
      endpoint: result.endpoint,
      usdtBalance,
      requestedAmount: transferAmount,
    }), { status: result.status || 500, headers: jsonHeaders });
  }

  const withdrawId = (result.data as Record<string, string>)?.id ?? "unknown";

  await supabase.from("audit_log").insert({
    event_type: "withdrawal_completed",
    entity_type: "withdrawals",
    entity_id: withdrawId,
    message: `Withdrawal submitted: ${transferAmount} USDT to ${destAddress.slice(0, 10)}... via ${destNetwork} — ID: ${withdrawId}`,
    metadata: { address: destAddress, network: destNetwork, amount: transferAmount, withdrawId, binanceResponse: result.data },
  });

  return new Response(JSON.stringify({
    success: true,
    status: "submitted",
    withdrawId,
    amount: transferAmount,
    address: destAddress,
    network: destNetwork,
    usdtBalanceBefore: usdtBalance,
    message: `Withdrawal of ${transferAmount} USDT submitted to ${destAddress.slice(0, 10)}... via ${destNetwork}. Binance withdrawal ID: ${withdrawId}`,
  }), { headers: jsonHeaders });
}

// ─── Sell every non-USDT balance to USDT ───────────────────────────

type SellResult = { coin: string; orderId: string | null; proceeds: number; error: string | null; skipped?: boolean };

async function sellNonUsdtBalances(skipCoins: Set<string> = new Set()): Promise<SellResult[]> {
  const balances = await getNonUsdtBalances();
  const results: SellResult[] = [];
  for (const bal of balances) {
    if (skipCoins.has(bal.coin)) {
      results.push({ coin: bal.coin, orderId: null, proceeds: 0, error: "Held by an open bot trade", skipped: true });
      continue;
    }
    const symbol = `${bal.coin}USDT`;
    const filters = await getSymbolFilters();
    const f = filters.get(symbol);

    if (!f) {
      results.push({ coin: bal.coin, orderId: null, proceeds: 0, error: `No ${symbol} trading pair`, skipped: true });
      continue;
    }
    if (bal.free * 1 < f.minNotional && bal.free < f.minQty) {
      results.push({ coin: bal.coin, orderId: null, proceeds: 0, error: `Balance too small to sell`, skipped: true });
      continue;
    }

    const result = await spotSell(bal.coin, bal.free);
    results.push({ coin: bal.coin, orderId: result.orderId, proceeds: result.proceeds, error: result.error });
  }
  return results;
}

// ─── Main Handler ───────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const path = url.pathname.replace("/binance-withdraw", "");

    // Fail closed: exchange principal is never an OMNI earnings source.
    if (!["/rules", "/test", "/balance", "/permissions", "/routes", "/routes/all"].includes(path) || req.method !== "GET") {
      return new Response(JSON.stringify({ success: false, error: "Binance collection, liquidation and withdrawals disabled. Use verified earned revenue only." }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const denied = path === "/harvest" || path === "/rules"
      ? await requireHarvestCaller(req)
      : await requireOperator(req, path);
    if (denied) return denied;

    // ── Withdrawal capability diagnostics (read-only) ────────────
    // Shows what the API key is actually allowed to do and which USDT
    // networks accept withdrawals right now.
    if (path === "/rules") {
      const [account, coinList] = await Promise.all([
        binanceSignedCall("/api/v3/account", {}),
        binanceSignedCall("/sapi/v1/capital/config/getall", {}),
      ]);
      const perms = account.ok
        ? {
            canWithdraw: (account.data as Record<string, unknown>).canWithdraw ?? null,
            canTrade: (account.data as Record<string, unknown>).canTrade ?? null,
          }
        : { error: account.raw.slice(0, 300), status: account.status };

      let usdtNetworks: unknown = null;
      if (coinList.ok && Array.isArray(coinList.data)) {
        const usdt = (coinList.data as Array<Record<string, unknown>>).find((c) => c.coin === "USDT");
        usdtNetworks = ((usdt?.networkList as Array<Record<string, unknown>>) ?? []).map((n) => ({
          network: n.network,
          withdrawEnable: n.withdrawEnable,
          depositEnable: n.depositEnable,
          withdrawFee: n.withdrawFee,
          withdrawMin: n.withdrawMin,
        }));
      } else {
        usdtNetworks = { error: coinList.raw.slice(0, 300), status: coinList.status };
      }

      return new Response(JSON.stringify({
        apiKeyConfigured: !!BINANCE_API_KEY && !!BINANCE_SECRET_KEY,
        permissions: perms,
        usdtNetworks,
        checkedAt: new Date().toISOString(),
      }, null, 2), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ─── Diagnostic ──────────────────────────────────────────────
    if (path === "/test") {
      const results: Record<string, unknown> = {
        api_key_set: !!BINANCE_API_KEY,
        secret_key_set: !!BINANCE_SECRET_KEY,
        proxy_url_set: !!Deno.env.get("BINANCE_PROXY_URL"),
      };

      try {
        const pr = await fetch(`${BINANCE_BASE}/api/v3/ping`);
        results.ping = { status: pr.status };
      } catch (e) {
        results.ping = { error: (e as Error).message };
      }

      const testResult = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
      results.final = {
        status: testResult.status,
        ok: testResult.ok,
        endpoint: testResult.endpoint,
        data: testResult.ok ? "API keys valid" : testResult.raw.slice(0, 300),
      };

      // Show non-USDT balances
      const balances = await getNonUsdtBalances();
      results.non_usdt_balances = balances;
      results.usdt_balance = await getUsdtBalance();

      return new Response(JSON.stringify(results, null, 2), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── Account balance ──────────────────────────────────────────
    if (path === "/balance") {
      const result = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
      if (!result.ok) {
        return new Response(JSON.stringify({
          ok: false,
          status: result.status,
          error: result.raw.slice(0, 300),
          endpoint: result.endpoint,
        }), {
          status: result.status || 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const coins = result.data as Array<{
        coin: string; name: string; free: string; locked: string; freeze: string; withdrawing: string;
        depositAllEnable: boolean; withdrawAllEnable: boolean;
        networkList: Array<{ network: string; withdrawEnable: boolean; depositEnable: boolean; withdrawFee: string; withdrawMin: string }>;
      }>;

      const nonZero = coins
        .filter((c) => parseFloat(c.free) > 0 || parseFloat(c.locked) > 0 || parseFloat(c.freeze) > 0 || parseFloat(c.withdrawing) > 0)
        .map((c) => ({
          coin: c.coin, name: c.name, free: c.free, locked: c.locked,
          withdrawing: c.withdrawing,
          networks: c.networkList?.map((n) => ({
            network: n.network, withdrawEnabled: n.withdrawEnable, depositEnabled: n.depositEnable,
            withdrawFee: n.withdrawFee, withdrawMin: n.withdrawMin,
          })),
        }));

      return new Response(JSON.stringify({
        ok: true, endpoint: result.endpoint,
        totalCoins: coins.length, nonZeroBalances: nonZero, allZero: nonZero.length === 0,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ─── API key permissions + egress IP ─────────────────────────
    if (path === "/permissions") {
      const [restrict, egressIp] = await Promise.all([
        binanceSignedCall("/api/v3/account", {}),
        fetch("https://api.ipify.org")
          .then((r) => r.text())
          .then((t) => t.trim())
          .catch(() => null),
      ]);
      if (!restrict.ok) {
        return new Response(JSON.stringify({
          ok: false,
          status: restrict.status,
          error: restrict.raw.slice(0, 300),
          egressIp,
          checkedAt: new Date().toISOString(),
        }), {
          status: restrict.status || 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const d = restrict.data as Record<string, unknown>;
      return new Response(JSON.stringify({
        ok: true,
        egressIp,
        enableWithdrawals: d.canWithdraw ?? null,
        enableSpotAndMarginTrading: d.canTrade ?? null,
        enableReading: restrict.ok ? true : null,
        checkedAt: new Date().toISOString(),
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ─── Order validation (Binance /order/test, never fills) ─────
    if (path === "/order-test") {
      const result = await binanceSignedCall("/api/v3/order/test", {
        symbol: "BTCUSDT",
        side: "BUY",
        type: "MARKET",
        quoteOrderQty: "10",
        recvWindow: "10000",
      }, "POST");
      return new Response(JSON.stringify({
        ok: result.ok,
        status: result.status,
        endpoint: result.endpoint,
        response: result.ok ? "Order accepted by Binance validation (not filled)" : result.raw.slice(0, 300),
        checkedAt: new Date().toISOString(),
      }), {
        status: result.ok ? 200 : (result.status || 500),
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── Routes listing ──────────────────────────────────────────
    if (path === "/routes") {
      const withdrawalId = url.searchParams.get("withdrawalId");
      if (!withdrawalId) {
        return new Response(JSON.stringify({ error: "withdrawalId required" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data, error } = await supabase
        .from("withdrawal_routes")
        .select("*")
        .eq("withdrawal_id", withdrawalId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ routes: data ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (path === "/routes/all") {
      const { data, error } = await supabase
        .from("withdrawal_routes")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ routes: data ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── Main collection: sell non-USDT coins to USDT ─────────────
    if (path === "" || path === "/") {
      const startTime = Date.now();
      const body = await req.json().catch(() => ({}));
      const withdrawalId = body.withdrawalId as string | undefined;

      // If withdrawalId provided, mark as processing
      if (withdrawalId) {
        const { data: withdrawal, error: wError } = await supabase
          .from("withdrawals")
          .select("*")
          .eq("id", withdrawalId)
          .maybeSingle();
        if (wError || !withdrawal) throw new Error("Collection record not found");
        if (withdrawal.status !== "pending") throw new Error(`Collection already ${withdrawal.status}`);
        await supabase.from("withdrawals")
          .update({ status: "confirmed", confirmed_at: new Date().toISOString() })
          .eq("id", withdrawalId);
      }

      const usdtBefore = await getUsdtBalance();
      // Protected coins: anything held by an open bot trade, plus the operator's
      // keep list. A sweep that market-sold a position's coin would force-close
      // that trade at market and break the stop-loss management loop.
      const { data: openBotTrades, error: botTradesError } = await supabase
        .from("paper_trades")
        .select("symbol")
        .eq("is_live", true)
        .eq("status", "open");
      if (botTradesError) {
        return new Response(JSON.stringify({
          success: false,
          error: "Could not load open bot trades; collection skipped to protect open positions",
        }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      const { data: cfgRow } = await supabase
        .from("withdrawal_config")
        .select("keep_coins")
        .eq("id", 1)
        .maybeSingle();
      const protectedCoins = new Set([
        ...(openBotTrades ?? []).map((t: { symbol: string }) => t.symbol.replace(/USDT$/, "")),
        ...((cfgRow?.keep_coins as string[] | null) ?? []),
      ]);
      const sellResults = await sellNonUsdtBalances(protectedCoins);
      const totalErrors = sellResults.filter((s) => s.error).length;

      const usdtAfter = await getUsdtBalance();
      const usdtGained = usdtAfter - usdtBefore;
      const latencyMs = Date.now() - startTime;

      // Determine success: any sells that went through
      const successfulSells = sellResults.filter((s) => s.orderId !== null);
      const attemptedSells = sellResults.filter((s) => !s.skipped);
      const success = attemptedSells.length === 0 || successfulSells.length > 0;

      // Record the route
      if (withdrawalId) {
        await supabase.from("withdrawal_routes").insert({
          withdrawal_id: withdrawalId,
          strategy: "spot-sell",
          ai_model: "live",
          ai_reasoning: success
            ? `Sold ${successfulSells.length} coins to USDT via spot market orders (+$${usdtGained.toFixed(2)} USDT)`
            : `Spot sell failed: ${totalErrors} errors`,
          endpoints_tried: successfulSells.map((s) => `${s.coin}USDT`),
          endpoint_results: sellResults.map((s) => ({
            coin: s.coin, orderId: s.orderId, proceeds: s.proceeds, error: s.error,
          })),
          chosen_endpoint: "spot-market",
          rapidapi_used: false,
          latency_ms: latencyMs,
          success,
        });
      }

      if (success) {
        if (withdrawalId) {
          await supabase.from("withdrawals").update({
            status: "completed",
            tx_hash: `SPOT-${successfulSells.length}x-${Date.now().toString(36)}`,
            completed_at: new Date().toISOString(),
          }).eq("id", withdrawalId);
        }

        await supabase.from("audit_log").insert({
          event_type: "collection_completed",
          entity_type: "withdrawals",
          entity_id: withdrawalId ?? "manual",
          message: `Revenue collected via spot sell: ${successfulSells.length} coins sold, +$${usdtGained.toFixed(2)} USDT. USDT balance: $${usdtBefore.toFixed(2)} -> $${usdtAfter.toFixed(2)}`,
          metadata: {
            usdt_before: usdtBefore,
            usdt_after: usdtAfter,
            usdt_gained: usdtGained,
            coins_sold: successfulSells.map((s) => s.coin),
            coins_skipped: sellResults.filter((s) => !s.orderId).map((s) => ({ coin: s.coin, reason: s.error })),
            latency_ms: latencyMs,
          },
        });

        return new Response(JSON.stringify({
          success: true,
          status: "completed",
          strategy: "spot-sell",
          usdtBefore,
          usdtAfter,
          usdtGained,
          coinsSold: successfulSells.map((s) => ({ coin: s.coin, orderId: s.orderId, proceeds: s.proceeds })),
          coinsSkipped: sellResults.filter((s) => !s.orderId).map((s) => ({ coin: s.coin, reason: s.error })),
          latencyMs,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } else {
        if (withdrawalId) {
          await supabase.from("withdrawals").update({
            status: "failed",
            error_message: `Spot sell failed: ${sellResults.map((s) => `${s.coin}: ${s.error}`).join("; ")}`,
          }).eq("id", withdrawalId);
        }

        await supabase.from("audit_log").insert({
          event_type: "collection_failed",
          entity_type: "withdrawals",
          entity_id: withdrawalId ?? "manual",
          message: `Revenue collection failed: ${sellResults.map((s) => `${s.coin}: ${s.error}`).join("; ")}`,
          metadata: { errors: sellResults, latency_ms: latencyMs },
        });

        return new Response(JSON.stringify({
          success: false,
          error: sellResults.map((s) => `${s.coin}: ${s.error}`).join("; "),
          status: "failed",
          latencyMs,
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // ─── Transfer USDT to external wallet ───────────────────────
    // ─── Operator-authorized transfer of USDT to an external wallet ───
    if (path === "/transfer") {
      const body = await req.json().catch(() => ({}));
      const { address, network, amount } = body as { address?: string; network?: string; amount?: number };

      let destAddress = address;
      let destNetwork = network;
      let transferAmount = amount;

      if (!destAddress || !destNetwork) {
        const { data: cfg } = await supabase
          .from("withdrawal_config")
          .select("*")
          .eq("id", 1)
          .maybeSingle();
        if (cfg) {
          destAddress = destAddress ?? cfg.destination_address;
          destNetwork = destNetwork ?? cfg.network;
        }
      }

      if (!destAddress || !destNetwork) {
        return new Response(JSON.stringify({
          success: false,
          error: "No destination address or network configured. Provide address + network in the request body or configure withdrawal_config.",
        }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      const usdtBalance = await getUsdtBalance();
      if (usdtBalance < 1) {
        return new Response(JSON.stringify({
          success: false,
          error: `Insufficient USDT balance: ${usdtBalance.toFixed(4)}. Minimum $1 required for withdrawal.`,
          usdtBalance,
        }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (transferAmount === undefined || transferAmount === null) {
        transferAmount = usdtBalance;
      }

      if (transferAmount > usdtBalance) {
        return new Response(JSON.stringify({
          success: false,
          error: `Requested ${transferAmount} exceeds available USDT balance ${usdtBalance.toFixed(4)}`,
          usdtBalance,
          requested: transferAmount,
        }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      return submitUsdtWithdrawal(destAddress, destNetwork, transferAmount, usdtBalance);
    }

    if (path === "/harvest") {
      const { data: cfg } = await supabase
        .from("withdrawal_config")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (!cfg) {
        return new Response(JSON.stringify({ success: false, error: "Withdrawal config is missing" }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!cfg.armed) {
        return new Response(JSON.stringify({ success: true, status: "disarmed" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: openTrades, error: openTradesError } = await supabase
        .from("paper_trades")
        .select("symbol")
        .eq("is_live", true)
        .eq("status", "open");
      if (openTradesError) {
        return new Response(JSON.stringify({ success: false, error: "Could not load open bot trades; harvest skipped" }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const botCoins = new Set([
        ...(openTrades ?? []).map((t: { symbol: string }) => t.symbol.replace(/USDT$/, "")),
        ...((cfg.keep_coins as string[] | null) ?? []),
      ]);

      const sold = (await sellNonUsdtBalances(botCoins)).filter((s) => s.orderId !== null);
      if (sold.length > 0) {
        await supabase.from("audit_log").insert({
          event_type: "auto_sell",
          entity_type: "withdrawals",
          entity_id: "harvest",
          message: `Auto-sell before harvest: sold ${sold.map((s) => s.coin).join(", ")} to USDT`,
          metadata: { coins_sold: sold.map((s) => ({ coin: s.coin, orderId: s.orderId, proceeds: s.proceeds })) },
        });
      }

      const usdtBalance = await getUsdtBalance();
      const reserve = Math.max(parseFloat(cfg.min_threshold) || 0, parseFloat(cfg.trading_reserve_usdt) || 0);
      const harvestAmount = Math.floor((usdtBalance - reserve) * 100) / 100;
      if (!(harvestAmount > 0)) {
        return new Response(JSON.stringify({ success: true, status: "below_threshold", usdtBalance, reserve }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const rules = await getUsdtWithdrawRules(cfg.network);
      if (!rules) {
        return new Response(JSON.stringify({ success: true, status: "skipped_rules_unavailable", harvestAmount, network: cfg.network }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      // If the configured network is disabled, fall back to any USDT network
      // that currently accepts withdrawals, cheapest fee first.
      let chosenNetwork = cfg.network;
      let chosenRules = rules;
      if (!rules.withdrawEnable) {
        const allResult = await binanceSignedCall("/sapi/v1/capital/config/getall", {});
        const candidates = ((allResult.ok && Array.isArray(allResult.data)
          ? (allResult.data as Array<{ coin: string; networkList?: Array<{ network: string; withdrawEnable: boolean; withdrawFee: string; withdrawMin: string }> }>).find((c) => c.coin === "USDT")?.networkList
          : undefined) ?? [])
          .filter((n) => n.withdrawEnable)
          .map((n) => ({ network: n.network, fee: parseFloat(n.withdrawFee) || 0, min: parseFloat(n.withdrawMin) || 0 }))
          .sort((a, b) => a.fee - b.fee);
        if (candidates.length === 0) {
          return new Response(JSON.stringify({ success: true, status: "skipped_no_enabled_network", harvestAmount, network: cfg.network }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        chosenNetwork = candidates[0].network;
        chosenRules = { withdrawMin: candidates[0].min, withdrawFee: candidates[0].fee, withdrawEnable: true };
      }
      const minSendable = Math.max(chosenRules.withdrawMin, chosenRules.withdrawFee);
      if (harvestAmount < minSendable || harvestAmount <= chosenRules.withdrawFee) {
        return new Response(JSON.stringify({ success: true, status: "below_withdraw_minimum", harvestAmount, withdrawMin: chosenRules.withdrawMin, withdrawFee: chosenRules.withdrawFee, network: chosenNetwork }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return submitUsdtWithdrawal(cfg.destination_address, chosenNetwork, harvestAmount, usdtBalance);
    }

    return new Response(JSON.stringify({ error: "Unknown route. Use /balance, /transfer, /rules, /routes, or / (sweep)" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("binance-withdraw error:", err);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
