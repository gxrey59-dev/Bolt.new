import { addDecimal, normalizeDecimal } from "./decimal.ts";
import type { ExchangeBalance } from "./binance.ts";

type CoinbaseAccount = { currency?: unknown; available?: unknown; hold?: unknown; balance?: unknown };
type FetchLike = typeof fetch;

const BASE_URL = "https://api.exchange.coinbase.com";

function decodeBase64(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", decodeBase64(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function normalizeCoinbaseBalances(input: unknown): ExchangeBalance[] {
  if (!Array.isArray(input)) throw new Error("Coinbase balance response was incomplete");
  const seen = new Set<string>();
  return input.map((row: CoinbaseAccount): ExchangeBalance => {
    const asset = typeof row?.currency === "string" ? row.currency.trim().toUpperCase() : "";
    const free = normalizeDecimal(row?.available ?? row?.balance);
    const locked = normalizeDecimal(row?.hold ?? "0");
    if (!/^[A-Z0-9]{1,20}$/.test(asset) || seen.has(asset) || free === null || locked === null) {
      throw new Error("Coinbase returned an invalid balance row");
    }
    seen.add(asset);
    return { exchange: "coinbase", asset, free, locked, total: addDecimal(free, locked) };
  }).filter(row => row.total !== "0");
}

export async function readCoinbaseBalances(fetchImpl: FetchLike = fetch): Promise<ExchangeBalance[]> {
  const apiKey = Deno.env.get("COINBASE_READONLY_API_KEY")?.trim() ?? "";
  const secret = Deno.env.get("COINBASE_READONLY_API_SECRET")?.trim() ?? "";
  const passphrase = Deno.env.get("COINBASE_READONLY_API_PASSPHRASE")?.trim() ?? "";
  if (!apiKey || !secret || !passphrase) throw new Error("Coinbase read-only credentials are not configured");
  const path = "/accounts";
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await hmacSha256Base64(secret, `${timestamp}GET${path}`);
  const response = await fetchImpl(`${BASE_URL}${path}`, {
    headers: {
      "CB-ACCESS-KEY": apiKey,
      "CB-ACCESS-SIGN": signature,
      "CB-ACCESS-TIMESTAMP": timestamp,
      "CB-ACCESS-PASSPHRASE": passphrase,
    },
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.text();
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { payload = null; }
  if (!response.ok) throw new Error(`Coinbase returned ${response.status}: ${body.slice(0, 200)}`);
  return normalizeCoinbaseBalances(payload);
}
