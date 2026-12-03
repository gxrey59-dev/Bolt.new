import type { HedgeMark } from './model';

export const hedgeChartSymbols = ['BTCUSD', 'ETHUSD', 'SOLUSD'] as const;
export const hedgeRanges = ['7D', '30D', '90D'] as const;
export type HedgeChartSymbol = typeof hedgeChartSymbols[number];
export type HedgeRange = typeof hedgeRanges[number];
export const hedgeDayMs = 86_400_000;
export const hedgeQuoteMaxAge = 5 * 60_000;
export const hedgeAccountMaxAge = 2 * 60_000;
export const hedgeCandleMaxAge = 2 * hedgeDayMs;

export type HedgeMarketPoint = { at: number; price: number };
export type HedgeQuoteSnapshot = { marks: HedgeMark[]; asOf: string };
export type HedgeMarketSnapshot = { symbol: HedgeChartSymbol; points: HedgeMarketPoint[]; asOf: string };

const usdPair = /^([A-Z0-9]{1,16})USD$/;
const decimal = /^\d{1,20}(?:\.\d{1,20})?$/;
const rangeDays: Record<HedgeRange, number> = { '7D': 7, '30D': 30, '90D': 90 };

export function parseSpotPrice(value: unknown): number | null {
  if (typeof value !== 'string' || !decimal.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function parseUsdReadback(raw: unknown, now: number): HedgeQuoteSnapshot | null {
  if (!Array.isArray(raw) || raw.length > 3500) return null;
  const accepted = new Map<string, { price: number; at: number; symbol: string }>();
  const ambiguous = new Set<string>();
  for (const row of raw) {
    if (typeof row?.symbol !== 'string') continue;
    const asset = usdPair.exec(row.symbol)?.[1];
    if (!asset || asset === 'USD' || ambiguous.has(asset)) continue;
    const price = parseSpotPrice(row.lastPrice);
    if (price === null || !Number.isSafeInteger(row.closeTime) || row.closeTime <= 0 ||
      row.closeTime > now + 60_000 || now - row.closeTime > hedgeQuoteMaxAge ||
      !Number.isSafeInteger(row.count) || row.count <= 0) continue;
    if (accepted.has(asset)) {
      accepted.delete(asset);
      ambiguous.add(asset);
      continue;
    }
    accepted.set(asset, { price, at: row.closeTime, symbol: row.symbol });
  }
  if (!accepted.size) return null;
  let oldest = Number.POSITIVE_INFINITY;
  const marks = [...accepted.entries()].map(([asset, { price, at, symbol }]) => {
    oldest = Math.min(oldest, at);
    return { asset, priceUsd: price, asOf: new Date(at).toISOString(), symbol };
  });
  return { marks, asOf: new Date(oldest).toISOString() };
}

export function parseClosedDailyCandles(raw: unknown, symbol: HedgeChartSymbol, now: number): HedgeMarketSnapshot | null {
  if (!Array.isArray(raw) || raw.length > 91) return null;
  const accepted = new Map<number, number>();
  const ambiguous = new Set<number>();
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const [opened,,,,close,,at] = row;
    const price = parseSpotPrice(close);
    if (price === null || !Number.isSafeInteger(at) || !Number.isSafeInteger(opened) || opened < 0 ||
      opened % hedgeDayMs !== 0 || at !== opened + hedgeDayMs - 1 || at >= now || ambiguous.has(at)) continue;
    if (accepted.has(at)) {
      accepted.delete(at);
      ambiguous.add(at);
      continue;
    }
    accepted.set(at, price);
  }
  const points = [...accepted.entries()].sort(([left], [right]) => left - right).map(([at, price]) => ({ at, price }));
  if (!points.length) return null;
  return { symbol, points, asOf: new Date(points[points.length - 1].at).toISOString() };
}

export function selectHedgeRange(snapshot: HedgeMarketSnapshot, range: HedgeRange, now: number): HedgeMarketSnapshot {
  const currentDay = Math.floor(now / hedgeDayMs) * hedgeDayMs;
  const start = currentDay - rangeDays[range] * hedgeDayMs;
  return { ...snapshot, points: snapshot.points.filter(point => point.at >= start) };
}
