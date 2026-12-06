import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { POLYGON_RPCS, TOKENS } from "./chain.ts";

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

const POLYGONSCAN_API = "https://api.etherscan.io/v2/api";
const POLYGONSCAN_KEY = Deno.env.get("POLYGON_API_KEY")?.trim() ?? "";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function requireOperator(req: Request): Promise<{ userId: string } | Response> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return json({ error: "Operator sign-in required" }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Operator sign-in required" }, 401);
  const { data: operator, error: opError } = await supabase
    .from("app_operators")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (opError) throw new Error(`Operator check failed: ${opError.message}`);
  if (!operator) return json({ error: "This account is not authorized to manage the swarm wallet" }, 403);
  return { userId: userData.user.id };
}

async function rpc(endpoint: string, method: string, params: unknown[]): Promise<string> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json() as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? "RPC error");
  if (typeof body.result !== "string" || !/^0x[0-9a-f]*$/i.test(body.result)) throw new Error("Malformed RPC result");
  return body.result;
}

function formatUnits(raw: string, decimals: number): string {
  const value = BigInt(raw === "0x" ? "0x0" : raw);
  const scale = 10n ** BigInt(decimals);
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return `${value / scale}${fraction ? `.${fraction}` : ""}`;
}

async function readBalances(address: string) {
  const padded = address.slice(2).toLowerCase().padStart(64, "0");
  return await Promise.any(POLYGON_RPCS.map(async (endpoint) => {
    const [native, ...tokens] = await Promise.all([
      rpc(endpoint, "eth_getBalance", [address, "latest"]),
      ...TOKENS.map((t) => rpc(endpoint, "eth_call", [{ to: t.address, data: `0x70a08231${padded}` }, "latest"])),
    ]);
    return {
      balances: [
        { symbol: "POL", amount: formatUnits(native, 18) },
        ...TOKENS.map((t, i) => ({ symbol: t.symbol, amount: formatUnits(tokens[i], t.decimals) })),
      ],
      checkedAt: new Date().toISOString(),
      source: new URL(endpoint).host,
    };
  })).catch(() => ({ balances: null, error: "Polygon balance providers are unavailable" }));
}

type ScanTx = { hash: string; from: string; to: string; value: string; timeStamp: string; contractAddress?: string; isError?: string };

async function scanList(action: "txlist" | "tokentx", address: string): Promise<ScanTx[]> {
  const params = new URLSearchParams({
    chainid: "137", module: "account", action, address,
    page: "1", offset: "25", sort: "desc", apikey: POLYGONSCAN_KEY,
  });
  const res = await fetch(`${POLYGONSCAN_API}?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`PolygonScan HTTP ${res.status}`);
  const body = await res.json() as { status?: string; message?: string; result?: unknown };
  if (Array.isArray(body.result)) return body.result as ScanTx[];
  if (body.message === "No transactions found") return [];
  throw new Error("PolygonScan rejected the request");
}

async function readDeposits(address: string) {
  if (!POLYGONSCAN_KEY) return { deposits: null, depositsError: "Deposit history is not configured" };
  try {
    const wallet = address.toLowerCase();
    const [native, tokens] = await Promise.all([scanList("txlist", address), scanList("tokentx", address)]);
    const known = new Map(TOKENS.map((t) => [t.address.toLowerCase(), t]));
    const deposits = [
      ...native
        .filter((tx) => tx.to?.toLowerCase() === wallet && tx.isError !== "1" && tx.value !== "0")
        .map((tx) => ({ symbol: "POL", amount: formatUnits(`0x${BigInt(tx.value).toString(16)}`, 18), tx })),
      ...tokens
        .filter((tx) => tx.to?.toLowerCase() === wallet && known.has(tx.contractAddress?.toLowerCase() ?? ""))
        .map((tx) => {
          const token = known.get(tx.contractAddress!.toLowerCase())!;
          return { symbol: token.symbol, amount: formatUnits(`0x${BigInt(tx.value).toString(16)}`, token.decimals), tx };
        }),
    ]
      .filter(({ tx }) => /^0x[0-9a-f]{64}$/i.test(tx.hash) && /^0x[0-9a-f]{40}$/i.test(tx.from))
      .map(({ symbol, amount, tx }) => ({ symbol, amount, hash: tx.hash, from: tx.from, at: new Date(Number(tx.timeStamp) * 1000).toISOString() }))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 15);
    return { deposits };
  } catch (err) {
    console.error(err);
    return { deposits: null, depositsError: "Deposit history is temporarily unavailable" };
  }
}


// The retired managed wallet is not consulted and this function never signs.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "GET") return json({ error: "Owner monitor is read-only. Managed wallet routes are retired." }, 405);
  if (!new URL(req.url).pathname.endsWith("/swarm-wallet/status")) return json({ error: "Not found" }, 404);
  try {
    const auth = await requireOperator(req);
    if (auth instanceof Response) return auth;
    const { data, error } = await supabase.rpc("rise_vault_wallet_settings");
    if (error) throw error;
    const address = data?.primary_evm;
    if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/.test(address)) {
      return json({ error: "Owner Polygon wallet is not configured" }, 503);
    }
    const balances = readBalances(address);
    const deposits = new URL(req.url).searchParams.get("history") === "1"
      ? readDeposits(address) : Promise.resolve({});
    const [balanceData, depositData] = await Promise.all([balances, deposits]);
    return json({ wallet: { address, chain: "polygon", read_only: true }, ...balanceData, ...depositData });
  } catch (err) {
    console.error(err);
    return json({ error: "Owner Polygon wallet status unavailable" }, 503);
  }
});
