import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { readCoinbaseBalances, type ExchangeBalance } from "./coinbase.ts";
import { isBalancesRoute } from "./route.ts";
import { buildBalanceResponse, type ExchangeResult } from "./response.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function requireOperator(req: Request): Promise<Response | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return jsonResponse({ error: "Operator sign-in required" }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return jsonResponse({ error: "Operator sign-in required" }, 401);
  const { data: operator, error } = await supabase.from("app_operators").select("user_id").eq("user_id", userData.user.id).maybeSingle();
  if (error) throw new Error(`Operator check failed: ${error.message}`);
  if (!operator) return jsonResponse({ error: "This account is not authorized to view exchange balances" }, 403);
  return null;
}

async function readExchange(exchange: ExchangeResult["exchange"], read: () => Promise<ExchangeBalance[]>): Promise<ExchangeResult> {
  try {
    return { exchange, status: "ready", balances: await read() };
  } catch (error) {
    return { exchange, status: "unavailable", balances: [], reason: error instanceof Error ? error.message : "Exchange balance readback unavailable" };
  }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "GET") return jsonResponse({ error: "Method not allowed" }, 405);
  if (!isBalancesRoute(new URL(req.url).pathname)) return jsonResponse({ error: "Unknown route" }, 404);
  try {
    const denied = await requireOperator(req);
    if (denied) return denied;
    // Coinbase Advanced Trade is the only exchange. Promise.all keeps the shape
    // ready for another independent readback without coupling failures.
    const results = await Promise.all([
      readExchange("coinbase", () => readCoinbaseBalances()),
    ]);
    return jsonResponse(buildBalanceResponse(results, new Date().toISOString()));
  } catch (error) {
    return jsonResponse({ ok: false, error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
