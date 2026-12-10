import type { SymbolLotFilters } from "./order-quantity.ts";

/**
 * Coinbase Exchange public market data for the paper engine. Internal symbols keep
 * their existing names (e.g. "SOLUSDT") so stored trades and configs stay valid;
 * each maps to the Coinbase USD market ("SOL-USD"). USD and USDT prices differ by
 * the stablecoin spread only, which is immaterial for paper fills.
 */
export const COINBASE_MARKET_BASE = "https://api.exchange.coinbase.com";

export type Candle = { openTime: number; open: number; high: number; low: number; close: number; volume: number; closeTime: number };
export type TickerData = { symbol: string; price: number; priceChangePercent: number; volume: number; high: number; low: number };
type FetchLike = typeof fetch;

const GRANULARITY: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "6h": 21600, "1d": 86400 };

export function coinbaseProductFor(symbol: string): string {
  const match = /^([A-Z0-9]{1,16}?)(USDT|USDC|USD)$/.exec(symbol);
  if (!match) throw new Error(`Unsupported symbol ${symbol}`);
  return `${match[1]}-USD`;
}

async function getJson(fetchImpl: FetchLike, path: string): Promise<unknown> {
  const response = await fetchImpl(`${COINBASE_MARKET_BASE}${path}`, {
    headers: { Accept: "application/json", "User-Agent": "rise-paper-engine" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Coinbase market ${response.status} for ${path}`);
  return await response.json();
}

function finite(value: unknown): number | null {
  const number = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(number) ? number : null;
}

/**
 * Most recent `limit` candles, oldest first, including the still-open interval
 * (as Binance klines did). Coinbase omits intervals with no trades.
 */
export async function fetchCandles(symbol: string, interval = "1h", limit = 100, fetchImpl: FetchLike = fetch): Promise<Candle[]> {
  const granularity = GRANULARITY[interval];
  if (!granularity) throw new Error(`Unsupported candle interval ${interval}`);
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new Error("Candle limit must be 1-300");
  const raw = await getJson(fetchImpl, `/products/${coinbaseProductFor(symbol)}/candles?granularity=${granularity}`);
  if (!Array.isArray(raw)) throw new Error(`Coinbase candles for ${symbol} were malformed`);
  const step = granularity * 1000;
  const candles = raw.map((row): Candle => {
    if (!Array.isArray(row) || row.length < 6) throw new Error(`Coinbase candles for ${symbol} were malformed`);
    const [time, low, high, open, close, volume] = row.map(finite);
    if ([time, low, high, open, close, volume].some(value => value === null)) throw new Error(`Coinbase candles for ${symbol} were malformed`);
    const openTime = (time as number) * 1000;
    return { openTime, open: open!, high: high!, low: low!, close: close!, volume: volume!, closeTime: openTime + step - 1 };
  });
  return candles.sort((left, right) => left.openTime - right.openTime).slice(-limit);
}

/** 24 h ticker per symbol from /stats; symbols without a Coinbase USD market are skipped. */
export async function fetchTickers(symbols: string[], fetchImpl: FetchLike = fetch): Promise<TickerData[]> {
  const settled = await Promise.allSettled(symbols.map(async (symbol): Promise<TickerData> => {
    const stats = await getJson(fetchImpl, `/products/${coinbaseProductFor(symbol)}/stats`) as Record<string, unknown>;
    const [open, high, low, last, volume] = [stats.open, stats.high, stats.low, stats.last, stats.volume].map(finite);
    if (last === null || last <= 0 || open === null || high === null || low === null || volume === null) throw new Error("bad stats");
    return { symbol, price: last, priceChangePercent: open > 0 ? (last - open) / open * 100 : 0, volume, high, low };
  }));
  return settled.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
}

/** Lot rules for paper sizing, from Coinbase product metadata. */
export async function fetchSymbolFilters(symbols: string[], fetchImpl: FetchLike = fetch): Promise<Map<string, SymbolLotFilters>> {
  const map = new Map<string, SymbolLotFilters>();
  await Promise.all(symbols.map(async symbol => {
    try {
      const product = await getJson(fetchImpl, `/products/${coinbaseProductFor(symbol)}`) as Record<string, unknown>;
      const step = typeof product.base_increment === "string" ? product.base_increment : "";
      map.set(symbol, {
        trading: product.status === "online" && product.trading_disabled !== true,
        minQty: finite(step) ?? 0,
        stepSize: step,
        minNotional: finite(product.min_market_funds) ?? 0,
      });
    } catch { /* unknown market: no entry, callers treat it as untradeable */ }
  }));
  return map;
}

/**
 * Up to `count` closed-or-open candles ending now, oldest first, paging backwards
 * 300 at a time (Coinbase's per-request cap). Stops early when history runs out.
 */
export async function fetchCandleHistory(symbol: string, interval: "1h" | "1d", count: number, fetchImpl: FetchLike = fetch, now = Date.now()): Promise<Candle[]> {
  const granularity = GRANULARITY[interval];
  const step = granularity * 1000;
  const product = coinbaseProductFor(symbol);
  const byOpen = new Map<number, Candle>();
  let end = Math.floor(now / step) * step;
  for (let fetched = 0; fetched < count;) {
    const size = Math.min(300, count - fetched);
    const start = end - (size - 1) * step;
    const query = new URLSearchParams({ granularity: String(granularity), start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    const raw = await getJson(fetchImpl, `/products/${product}/candles?${query}`);
    if (!Array.isArray(raw) || raw.length === 0) break;
    for (const row of raw) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const [time, low, high, open, close, volume] = row.map(finite);
      if ([time, low, high, open, close, volume].some(value => value === null)) continue;
      const openTime = (time as number) * 1000;
      byOpen.set(openTime, { openTime, open: open!, high: high!, low: low!, close: close!, volume: volume!, closeTime: openTime + step - 1 });
    }
    fetched += size;
    end = start - step;
  }
  return [...byOpen.values()].sort((left, right) => left.openTime - right.openTime).slice(-count);
}
