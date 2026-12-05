// Stage 1 — read-only exchange intake.
//
// Reads spot balances from Binance.US and Coinbase Advanced Trade and normalizes
// them to {exchange, asset, free, locked, total}. Rules this module enforces:
//   * GET requests only. No order, transfer or withdrawal endpoint is reachable from here.
//   * Amounts stay exact decimal strings end to end (no floats), so they can match the
//     exchange apps to the cent.
//   * On any failure an exchange reports status "unavailable" with a reason and an EMPTY
//     balance list. Nothing simulated, cached or guessed is ever substituted.
//   * Coinbase keys that can trade or transfer are refused (read-only until Stage 4).
//
// Runtime-neutral (Deno edge functions and Node tests): only fetch, crypto.subtle,
// atob/btoa and TextEncoder are used, and every network call goes through an injected fetch.

export type ExchangeId = 'binance_us' | 'coinbase';

export interface NormalizedBalance {
  exchange: ExchangeId;
  asset: string;
  free: string;
  locked: string;
  total: string;
}

export type UnavailableReason =
  | 'not_configured'
  | 'auth_failed'
  | 'key_not_read_only'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'exchange_error'
  | 'invalid_response';

export interface ExchangeReport {
  exchange: ExchangeId;
  status: 'ok' | 'unavailable';
  reason: UnavailableReason | null;
  detail: string | null;
  /** True only when the exchange itself confirmed the key cannot trade or transfer. */
  readOnlyVerified: boolean;
  balances: NormalizedBalance[];
  fetchedAt: string;
}

export interface IntakeResult {
  status: 'ok' | 'partial' | 'unavailable';
  balances: NormalizedBalance[];
  exchanges: ExchangeReport[];
  fetchedAt: string;
}

export interface IntakeDeps {
  fetch: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

export interface BinanceUsCredentials { apiKey?: string; secretKey?: string }
export interface CoinbaseCredentials { keyName?: string; privateKey?: string }

export class IntakeError extends Error {
  reason: UnavailableReason;
  constructor(reason: UnavailableReason, message: string) {
    super(message);
    this.name = 'IntakeError';
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------
// Exact decimal handling
// ---------------------------------------------------------------------------

const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const ASSET_PATTERN = /^[A-Za-z0-9]{1,20}$/;

/** Validates a non-negative plain decimal string and strips redundant zeros. */
export function normalizeDecimal(value: unknown): string {
  if (typeof value !== 'string' || !DECIMAL_PATTERN.test(value.trim())) {
    throw new IntakeError('invalid_response', 'Exchange returned a balance that is not a plain non-negative decimal');
  }
  const [rawInt, rawFrac = ''] = value.trim().split('.');
  const int = rawInt.replace(/^0+(?=\d)/, '');
  const frac = rawFrac.replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

export function addDecimal(a: string, b: string): string {
  const [ai, af = ''] = normalizeDecimal(a).split('.');
  const [bi, bf = ''] = normalizeDecimal(b).split('.');
  const scale = Math.max(af.length, bf.length);
  const sum = BigInt(ai + af.padEnd(scale, '0')) + BigInt(bi + bf.padEnd(scale, '0'));
  if (scale === 0) return sum.toString();
  const digits = sum.toString().padStart(scale + 1, '0');
  return normalizeDecimal(`${digits.slice(0, -scale)}.${digits.slice(-scale)}`);
}

export const isZeroDecimal = (value: string) => normalizeDecimal(value) === '0';

function balance(exchange: ExchangeId, asset: unknown, free: unknown, locked: unknown): NormalizedBalance {
  if (typeof asset !== 'string' || !ASSET_PATTERN.test(asset)) {
    throw new IntakeError('invalid_response', 'Exchange returned an unrecognized asset code');
  }
  const f = normalizeDecimal(free);
  const l = normalizeDecimal(locked);
  return { exchange, asset: asset.toUpperCase(), free: f, locked: l, total: addDecimal(f, l) };
}

/** Merges rows for the same asset and drops zero totals. Sorted for stable output. */
function consolidate(rows: NormalizedBalance[]): NormalizedBalance[] {
  const byAsset = new Map<string, NormalizedBalance>();
  for (const row of rows) {
    const prior = byAsset.get(row.asset);
    byAsset.set(row.asset, prior ? {
      ...prior,
      free: addDecimal(prior.free, row.free),
      locked: addDecimal(prior.locked, row.locked),
      total: addDecimal(prior.total, row.total),
    } : row);
  }
  return [...byAsset.values()].filter(row => !isZeroDecimal(row.total)).sort((x, y) => x.asset.localeCompare(y.asset));
}

// ---------------------------------------------------------------------------
// HTTP helpers (GET only)
// ---------------------------------------------------------------------------

function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  return out.slice(0, 200);
}

function reasonForStatus(status: number): UnavailableReason {
  if (status === 401 || status === 403) return 'auth_failed';
  if (status === 418 || status === 429) return 'rate_limited';
  return 'exchange_error';
}

async function getJson(
  deps: IntakeDeps,
  url: string,
  headers: Record<string, string>,
  secrets: (string | undefined)[],
  errorField: (body: unknown) => string | undefined,
): Promise<unknown> {
  let res: Response;
  try {
    res = await deps.fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(deps.timeoutMs ?? 12_000) });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new IntakeError('timeout', 'Exchange did not respond in time');
    throw new IntakeError('network_error', 'Exchange could not be reached');
  }
  const text = await res.text().catch(() => '');
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* handled below */ }
  if (!res.ok) {
    const message = errorField(body) ?? `HTTP ${res.status}`;
    throw new IntakeError(reasonForStatus(res.status), redact(`Exchange returned ${res.status}: ${message}`, secrets));
  }
  if (body === null || typeof body !== 'object') throw new IntakeError('invalid_response', 'Exchange returned a non-JSON response');
  return body;
}

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64Decode(text: string) {
  const binary = atob(text.replace(/\s+/g, ''));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

// ---------------------------------------------------------------------------
// Binance.US — HMAC-SHA256 signed GET /api/v3/account
// ---------------------------------------------------------------------------

export const BINANCE_US_BASE = 'https://api.binance.us';

export async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message))));
}

export async function readBinanceUs(creds: BinanceUsCredentials, deps: IntakeDeps): Promise<NormalizedBalance[]> {
  const apiKey = creds.apiKey?.trim();
  const secretKey = creds.secretKey?.trim();
  if (!apiKey || !secretKey) throw new IntakeError('not_configured', 'Binance.US read-only API key is not configured');
  const query = new URLSearchParams({ recvWindow: '10000', timestamp: String((deps.now ?? Date.now)()) });
  query.set('signature', await hmacSha256Hex(secretKey, query.toString()));
  const body = await getJson(
    deps,
    `${BINANCE_US_BASE}/api/v3/account?${query}`,
    { 'X-MBX-APIKEY': apiKey },
    [apiKey, secretKey],
    b => (b as { msg?: string } | null)?.msg,
  ) as { balances?: unknown };
  if (!Array.isArray(body.balances)) throw new IntakeError('invalid_response', 'Binance.US account response had no balance list');
  return consolidate(body.balances.map(row => {
    const r = row as { asset?: unknown; free?: unknown; locked?: unknown };
    return balance('binance_us', r.asset, r.free, r.locked);
  }));
}

// ---------------------------------------------------------------------------
// Coinbase Advanced Trade — CDP key JWT (Ed25519 or ECDSA P-256)
// ---------------------------------------------------------------------------

export const COINBASE_HOST = 'api.coinbase.com';
const COINBASE_MAX_PAGES = 20;

type SigningKey = { alg: 'EdDSA' | 'ES256'; key: CryptoKey };

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let n = length; n > 0; n >>= 8) bytes.unshift(n & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function der(tag: number, content: Uint8Array | number[]): number[] {
  const body = Array.from(content);
  return [tag, ...derLength(body.length), ...body];
}

/** Wraps a SEC1 "EC PRIVATE KEY" (P-256) in a PKCS#8 envelope so WebCrypto can import it. */
export function sec1ToPkcs8(sec1: Uint8Array) {
  const algorithm = der(0x30, [
    ...der(0x06, [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]), // id-ecPublicKey
    ...der(0x06, [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]), // prime256v1
  ]);
  return Uint8Array.from(der(0x30, [...der(0x02, [0]), ...algorithm, ...der(0x04, sec1)]));
}

function pemBody(pem: string) {
  return base64Decode(pem.replace(/-----(BEGIN|END)[^-]+-----/g, ''));
}

export async function importCoinbaseKey(privateKey: string): Promise<SigningKey> {
  const text = privateKey.replace(/\\n/g, '\n').trim();
  try {
    if (text.includes('BEGIN EC PRIVATE KEY')) {
      const key = await crypto.subtle.importKey('pkcs8', sec1ToPkcs8(pemBody(text)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      return { alg: 'ES256', key };
    }
    if (text.includes('BEGIN PRIVATE KEY')) {
      const key = await crypto.subtle.importKey('pkcs8', pemBody(text), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      return { alg: 'ES256', key };
    }
    // CDP Ed25519 secret: base64 of 64 bytes (32-byte seed + 32-byte public key) or a bare seed.
    const raw = base64Decode(text);
    if (raw.length !== 64 && raw.length !== 32) throw new Error('length');
    const pkcs8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...raw.slice(0, 32)]);
    const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']);
    return { alg: 'EdDSA', key };
  } catch {
    throw new IntakeError('not_configured', 'Coinbase private key is not a valid Ed25519 or ECDSA P-256 CDP key');
  }
}

export async function buildCoinbaseJwt(keyName: string, signing: SigningKey, method: string, path: string, nowMs: number): Promise<string> {
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const nbf = Math.floor(nowMs / 1000);
  const header = { alg: signing.alg, typ: 'JWT', kid: keyName, nonce };
  // The uri claim never includes the query string.
  const claims = { sub: keyName, iss: 'cdp', nbf, exp: nbf + 120, uri: `${method.toUpperCase()} ${COINBASE_HOST}${path}` };
  const input = `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.${base64UrlEncode(encoder.encode(JSON.stringify(claims)))}`;
  const algorithm = signing.alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'Ed25519' };
  const signature = new Uint8Array(await crypto.subtle.sign(algorithm, signing.key, encoder.encode(input)));
  return `${input}.${base64UrlEncode(signature)}`;
}

export async function readCoinbase(creds: CoinbaseCredentials, deps: IntakeDeps): Promise<{ balances: NormalizedBalance[]; readOnlyVerified: boolean }> {
  const keyName = creds.keyName?.trim();
  const privateKey = creds.privateKey?.trim();
  if (!keyName || !privateKey) throw new IntakeError('not_configured', 'Coinbase read-only CDP key is not configured');
  const signing = await importCoinbaseKey(privateKey);
  const now = deps.now ?? Date.now;
  const errorField = (b: unknown) => {
    const body = b as { message?: string; error?: string } | null;
    return body?.message ?? body?.error;
  };
  const get = async (path: string, query = '') => getJson(
    deps,
    `https://${COINBASE_HOST}${path}${query ? `?${query}` : ''}`,
    { Authorization: `Bearer ${await buildCoinbaseJwt(keyName, signing, 'GET', path, now())}` },
    [keyName, privateKey],
    errorField,
  );

  // Refuse keys that could trade or move funds before reading anything else.
  const perms = await get('/api/v3/brokerage/key_permissions') as { can_view?: unknown; can_trade?: unknown; can_transfer?: unknown };
  if (perms.can_trade === true || perms.can_transfer === true) {
    throw new IntakeError('key_not_read_only', 'Coinbase key has trade or transfer permission; Stage 1 accepts view-only keys');
  }
  if (perms.can_view !== true) throw new IntakeError('auth_failed', 'Coinbase key does not have view permission');

  const rows: NormalizedBalance[] = [];
  let cursor = '';
  for (let page = 0; page < COINBASE_MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: '250' });
    if (cursor) query.set('cursor', cursor);
    const body = await get('/api/v3/brokerage/accounts', query.toString()) as { accounts?: unknown; has_next?: unknown; cursor?: unknown };
    if (!Array.isArray(body.accounts)) throw new IntakeError('invalid_response', 'Coinbase accounts response had no account list');
    for (const account of body.accounts) {
      const a = account as { currency?: unknown; available_balance?: { value?: unknown }; hold?: { value?: unknown } };
      rows.push(balance('coinbase', a.currency, a.available_balance?.value, a.hold?.value ?? '0'));
    }
    if (body.has_next !== true) return { balances: consolidate(rows), readOnlyVerified: true };
    if (typeof body.cursor !== 'string' || !body.cursor) throw new IntakeError('invalid_response', 'Coinbase reported more accounts without a cursor');
    cursor = body.cursor;
  }
  throw new IntakeError('exchange_error', `Coinbase returned more than ${COINBASE_MAX_PAGES} pages of accounts`);
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

export interface IntakeConfig {
  binanceUs: BinanceUsCredentials;
  coinbase: CoinbaseCredentials;
}

async function report(
  exchange: ExchangeId,
  now: () => number,
  read: () => Promise<{ balances: NormalizedBalance[]; readOnlyVerified: boolean }>,
): Promise<ExchangeReport> {
  try {
    const { balances, readOnlyVerified } = await read();
    return {
      exchange, status: 'ok', reason: null,
      detail: readOnlyVerified ? null : 'Exchange does not expose key permissions; confirm this key is read-only in the exchange settings',
      readOnlyVerified, balances, fetchedAt: new Date(now()).toISOString(),
    };
  } catch (error) {
    const known = error instanceof IntakeError;
    return {
      exchange, status: 'unavailable',
      reason: known ? error.reason : 'exchange_error',
      detail: known ? error.message : 'Unexpected intake failure',
      readOnlyVerified: false, balances: [], fetchedAt: new Date(now()).toISOString(),
    };
  }
}

export async function collectBalances(config: IntakeConfig, deps: IntakeDeps): Promise<IntakeResult> {
  const now = deps.now ?? Date.now;
  const exchanges = await Promise.all([
    report('binance_us', now, async () => ({ balances: await readBinanceUs(config.binanceUs, deps), readOnlyVerified: false })),
    report('coinbase', now, () => readCoinbase(config.coinbase, deps)),
  ]);
  const okCount = exchanges.filter(e => e.status === 'ok').length;
  return {
    status: okCount === exchanges.length ? 'ok' : okCount === 0 ? 'unavailable' : 'partial',
    balances: exchanges.flatMap(e => e.balances),
    exchanges,
    fetchedAt: new Date(now()).toISOString(),
  };
}
