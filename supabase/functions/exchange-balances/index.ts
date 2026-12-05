// Stage 1 exchange intake: GET /exchange-balances/balances
// Read-only. Operator sign-in required. Uses dedicated READ-ONLY keys only — it never
// falls back to the trading keys used by binance-account / binance-withdraw.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { collectBalances } from "../_shared/exchangeIntake.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" };

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const env = (name: string) => Deno.env.get(name)?.trim() || undefined;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function logIntruder(req: Request, route: string, reason: string, detail: string): void {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || null;
  void supabase.from("intruder_events").insert({
    function_name: "exchange-balances",
    route,
    method: req.method,
    client_ip: ip,
    reason,
    detail,
  }).then(
    () => {},
    (err) => console.error("intruder_events insert failed:", err?.message ?? err),
  );
}

async function requireOperator(req: Request, route: string): Promise<Response | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) {
    logIntruder(req, route, "no_token", "Missing Authorization header");
    return jsonResponse({ error: "Operator sign-in required" }, 401);
  }
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) {
    logIntruder(req, route, "invalid_token", "Token rejected by auth");
    return jsonResponse({ error: "Operator sign-in required" }, 401);
  }
  const { data: operator, error: opError } = await supabase
    .from("app_operators")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (opError) throw new Error(`Operator check failed: ${opError.message}`);
  if (!operator) {
    logIntruder(req, route, "not_operator", `Signed-in user ${userData.user.id} is not an operator`);
    return jsonResponse({ error: "This account is not authorized to view exchange balances" }, 403);
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "GET") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const route = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop() ?? "unknown";
    const denied = await requireOperator(req, route);
    if (denied) return denied;
    if (route !== "balances") return jsonResponse({ error: "Unknown route" }, 404);

    const result = await collectBalances({
      binanceUs: { apiKey: env("BINANCE_US_READONLY_API_KEY"), secretKey: env("BINANCE_US_READONLY_SECRET_KEY") },
      coinbase: { keyName: env("COINBASE_READONLY_KEY_NAME"), privateKey: env("COINBASE_READONLY_PRIVATE_KEY") },
    }, { fetch });
    return jsonResponse(result, result.status === "unavailable" ? 503 : 200);
  } catch (err) {
    // Only the operator gate can reach here; exchange failures are reported per exchange.
    console.error("exchange-balances failed:", err instanceof Error ? err.message : err);
    return jsonResponse({ status: "unavailable", balances: [], exchanges: [], error: "Balance intake failed before reading exchanges" }, 503);
  }
});
