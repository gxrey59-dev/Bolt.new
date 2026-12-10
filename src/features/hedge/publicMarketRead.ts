import { createSharedRead } from '../../lib/sharedRead.ts';

/**
 * Coinbase Exchange public market data (no key, CORS-enabled). Coinbase
 * responses are adapted into the row shapes the existing verifiers already
 * check, so freshness and consistency rules stay in one place.
 */
const sharePublic = createSharedRead<unknown>();
export const publicMarketBase = 'https://api.exchange.coinbase.com/';
export const publicMarketName = 'Coinbase';

/** Public spot reads share an in-flight request without sending an operator session. */
export function publicMarketRead(path: string, signal?: AbortSignal): Promise<unknown> {
  const url = publicMarketBase + path;
  return sharePublic(url, async () => {
    const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw Error(`${publicMarketName} market data unavailable.`);
    const data = await response.text();
    if (data.length > 2_000_000) throw Error(`${publicMarketName} market response was too large.`);
    return JSON.parse(data) as unknown;
  }, signal);
}

/** "BTCUSD" → "BTC-USD". */
export function coinbaseProductId(symbol: string): string {
  const match = /^([A-Z0-9]{1,16})(USD)$/.exec(symbol);
  if (!match) throw Error('Unsupported USD pair.');
  return `${match[1]}-${match[2]}`;
}

/** Candles whose open time lies in [startMs, lastOpenMs]. Coinbase caps a request at 300 candles. */
export function coinbaseCandlePath(symbol: string, granularitySeconds: number, startMs: number, lastOpenMs: number): string {
  const query = new URLSearchParams({
    granularity: String(granularitySeconds), start: new Date(startMs).toISOString(), end: new Date(lastOpenMs).toISOString(),
  });
  return `products/${coinbaseProductId(symbol)}/candles?${query}`;
}

function decimalString(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const text = value.toString();
  return /e/i.test(text) ? value.toFixed(20).replace(/\.?0+$/, '') : text;
}

/**
 * Coinbase candle rows are [time(s), low, high, open, close, volume], newest first, and omit
 * intervals with no trades. Returns oldest-first kline rows
 * [openMs, open, high, low, close, volume, closeMs, quoteVolume, tradedFlag], or null on any malformed row.
 * Coinbase reports no trade count: tradedFlag is 1 when volume > 0, else 0, so empty bars still fail closed.
 */
export function coinbaseCandlesAsKlines(raw: unknown, granularityMs: number): unknown[] | null {
  if (!Array.isArray(raw) || raw.length > 300) return null;
  const rows: unknown[][] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6 || !Number.isSafeInteger(row[0])) return null;
    const [time, low, high, open, close, volume] = row as number[];
    const values = [open, high, low, close, volume].map(decimalString);
    if (values.some(value => value === null)) return null;
    const openMs = time * 1000;
    rows.push([openMs, values[0], values[1], values[2], values[3], values[4], openMs + granularityMs - 1, '0', volume > 0 ? 1 : 0]);
  }
  return rows.sort((left, right) => (left[0] as number) - (right[0] as number));
}

/**
 * Ticker rows adapted to { symbol, lastPrice, closeTime, count }. closeTime is the observation time;
 * a ticker whose last trade is older than 24 h is dropped (count 0), matching a 24 h ticker window.
 */
export function coinbaseTickerAsQuote(symbol: string, raw: unknown, observedAt: number) {
  const row = raw as { price?: unknown; time?: unknown } | null;
  const lastTrade = typeof row?.time === 'string' ? Date.parse(row.time) : NaN;
  const traded = Number.isFinite(lastTrade) && lastTrade <= observedAt + 60_000 && observedAt - lastTrade <= 86_400_000;
  return { symbol, lastPrice: row?.price, closeTime: observedAt, count: traded ? 1 : 0 };
}

/** Reads USD tickers for the given assets; individual misses (no USD market) are skipped, not fatal. */
export async function readCoinbaseQuotes(assets: readonly string[], signal?: AbortSignal) {
  const unique = [...new Set(assets.filter(asset => /^[A-Z0-9]{1,16}$/.test(asset) && asset !== 'USD'))].slice(0, 40);
  const settled = await Promise.allSettled(unique.map(async asset => {
    const symbol = `${asset}USD`;
    const raw = await publicMarketRead(`products/${coinbaseProductId(symbol)}/ticker`, signal);
    return coinbaseTickerAsQuote(symbol, raw, Date.now());
  }));
  signal?.throwIfAborted();
  return settled.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
}
