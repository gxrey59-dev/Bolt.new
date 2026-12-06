import { addDecimal, normalizeDecimal } from "./decimal.ts";

export type ExchangeBalance = {
  exchange: "binance_us" | "coinbase";
  asset: string;
  free: string;
  locked: string;
  total: string;
};

type BinanceBalance = { asset?: unknown; free?: unknown; locked?: unknown };
type FetchLike = typeof fetch;

const BASE_URL = "https://api.binance.us";

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function normalizeBinanceBalances(input: unknown): ExchangeBalance[] {
  if (!Array.isArray(input)) throw new Error("Binance balance response was incomplete");
  const seen = new Set<string>();
  return input.map((row: BinanceBalance): ExchangeBalance => {
    const asset = typeof row?.asset === "string" ? row.asset.trim().toUpperCase() : "";
    const free = normalizeDecimal(row?.free);
    const locked = normalizeDecimal(row?.locked);
    if (!/^[A-Z0-9]{1,20}$/.test(asset) || seen.has(asset) || free === null || locked === null) {
      throw new Error("Binance returned an invalid balance row");
    }
    seen.add(asset);
    return { exchange: "binance_us", asset, free, locked, total: addDecimal(free, locked) };
  }).filter(row => row.total !== "0");
}

export async function readBinanceBalances(fetchImpl: FetchLike = fetch): Promise<ExchangeBalance[]> {
  const apiKey = Deno.env.get("BINANCE_READONLY_API_KEY")?.trim() ?? "";
  const secret = Deno.env.get("BINANCE_READONLY_SECRET_KEY")?.trim() ?? "";
  if (!apiKey || !secret) throw new Error("Binance.US read-only credentials are not configured");
  const query = new URLSearchParams({ recvWindow: "10000", timestamp: Date.now().toString() });
  query.set("signature", await hmacSha256Hex(secret, query.toString()));
  const response = await fetchImpl(`${BASE_URL}/api/v3/account?${query.toString()}`, {
    headers: { "X-MBX-APIKEY": apiKey },
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.text();
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { payload = null; }
  if (!response.ok) {
    const message = payload && typeof payload === "object" && typeof (payload as { msg?: unknown }).msg === "string"
      ? (payload as { msg: string }).msg : body.slice(0, 200);
    throw new Error(`Binance.US returned ${response.status}: ${message}`);
  }
  return normalizeBinanceBalances((payload as { balances?: unknown })?.balances);
}
