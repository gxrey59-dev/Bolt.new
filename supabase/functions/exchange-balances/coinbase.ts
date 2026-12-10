import { addDecimal, normalizeDecimal } from "./decimal.ts";

// Coinbase Advanced Trade (CDP API key, ES256 JWT). Read-only: the key must be
// created with "View" permission only; this module never calls trade or
// transfer endpoints.
export type ExchangeBalance = {
  exchange: "coinbase";
  asset: string;
  free: string;
  locked: string;
  total: string;
};

type Money = { value?: unknown; currency?: unknown };
type AdvancedTradeAccount = { currency?: unknown; available_balance?: Money; hold?: Money };
type AccountsPage = { accounts?: unknown; has_next?: unknown; cursor?: unknown };
type FetchLike = typeof fetch;
type EnvReader = (name: string) => string | undefined;

export const COINBASE_HOST = "api.coinbase.com";
export const ACCOUNTS_PATH = "/api/v3/brokerage/accounts";
const MAX_PAGES = 20;

const P256_OID = [0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
const EC_PUBLIC_KEY_OID = [0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let value = length; value > 0; value >>= 8) bytes.unshift(value & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function der(tag: number, body: number[]): number[] {
  return [tag, ...derLength(body.length), ...body];
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

/** Accepts the CDP "EC PRIVATE KEY" (SEC1) PEM or a PKCS#8 "PRIVATE KEY" PEM; returns PKCS#8 DER. */
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replace(/\\n/g, "\n").trim();
  const match = text.match(/-----BEGIN (EC )?PRIVATE KEY-----([\s\S]+?)-----END (EC )?PRIVATE KEY-----/);
  if (!match) throw new Error("Coinbase private key is not a PEM private key");
  const body = base64ToBytes(match[2].replace(/\s+/g, ""));
  if (!match[1]) return body;
  const algorithm = der(0x30, [...EC_PUBLIC_KEY_OID, ...P256_OID]);
  const pkcs8 = der(0x30, [0x02, 0x01, 0x00, ...algorithm, ...der(0x04, Array.from(body))]);
  return new Uint8Array(pkcs8);
}

function randomNonceHex(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** One JWT per request, valid for 120 s, scoped to "METHOD host+path" (no query string). */
export async function buildCoinbaseJwt(keyName: string, privateKeyPem: string, method: string, path: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(privateKeyPem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = { alg: "ES256", typ: "JWT", kid: keyName, nonce: randomNonceHex() };
  const payload = { iss: "cdp", sub: keyName, nbf: nowSeconds, exp: nowSeconds + 120, uri: `${method} ${COINBASE_HOST}${path}` };
  const signingInput = `${base64UrlJson(header)}.${base64UrlJson(payload)}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}

export function normalizeCoinbaseBalances(input: unknown): ExchangeBalance[] {
  if (!Array.isArray(input)) throw new Error("Coinbase balance response was incomplete");
  const seen = new Set<string>();
  return input.map((row: AdvancedTradeAccount): ExchangeBalance => {
    const asset = typeof row?.currency === "string" ? row.currency.trim().toUpperCase() : "";
    const free = normalizeDecimal(row?.available_balance?.value);
    const locked = normalizeDecimal(row?.hold?.value ?? "0");
    if (!/^[A-Z0-9]{1,20}$/.test(asset) || seen.has(asset) || free === null || locked === null) {
      throw new Error("Coinbase returned an invalid balance row");
    }
    seen.add(asset);
    return { exchange: "coinbase", asset, free, locked, total: addDecimal(free, locked) };
  }).filter(row => row.total !== "0");
}

const denoEnv: EnvReader = name => (globalThis as { Deno?: { env: { get(name: string): string | undefined } } }).Deno?.env.get(name);

export async function readCoinbaseBalances(fetchImpl: FetchLike = fetch, env: EnvReader = denoEnv): Promise<ExchangeBalance[]> {
  const keyName = env("COINBASE_READONLY_API_KEY_NAME")?.trim() ?? "";
  const privateKey = env("COINBASE_READONLY_API_PRIVATE_KEY")?.trim() ?? "";
  if (!keyName || !privateKey) throw new Error("Coinbase read-only credentials are not configured");
  const rows: unknown[] = [];
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: "250", ...(cursor ? { cursor } : {}) });
    const token = await buildCoinbaseJwt(keyName, privateKey, "GET", ACCOUNTS_PATH);
    const response = await fetchImpl(`https://${COINBASE_HOST}${ACCOUNTS_PATH}?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`Coinbase returned ${response.status}: ${body.slice(0, 200)}`);
    let payload: AccountsPage | null;
    try { payload = JSON.parse(body); } catch { payload = null; }
    if (!payload || !Array.isArray(payload.accounts)) throw new Error("Coinbase balance response was incomplete");
    rows.push(...payload.accounts);
    if (payload.has_next !== true) return normalizeCoinbaseBalances(rows);
    if (typeof payload.cursor !== "string" || !payload.cursor) throw new Error("Coinbase pagination cursor was missing");
    cursor = payload.cursor;
  }
  throw new Error("Coinbase returned more account pages than expected");
}
