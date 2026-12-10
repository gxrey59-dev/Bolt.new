import assert from "node:assert/strict";
import { test } from "node:test";
import { coinbaseProductFor, fetchCandleHistory, fetchCandles, fetchSymbolFilters, fetchTickers } from "./coinbase-market.ts";

function routes(table: Record<string, unknown>, seen: string[] = []) {
  return (async (url: string) => {
    const target = new URL(url);
    seen.push(target.pathname + target.search);
    assert.equal(target.origin, "https://api.exchange.coinbase.com");
    const body = table[target.pathname];
    return body === undefined ? new Response('{"message":"NotFound"}', { status: 404 }) : Response.json(body);
  }) as typeof fetch;
}

test("internal symbols map to Coinbase USD markets", () => {
  assert.equal(coinbaseProductFor("SOLUSDT"), "SOL-USD");
  assert.equal(coinbaseProductFor("BTCUSD"), "BTC-USD");
  assert.equal(coinbaseProductFor("USDCUSD"), "USDC-USD");
  assert.throws(() => coinbaseProductFor("sol"), /Unsupported/);
});

test("candles come back oldest first, trimmed to the limit, with Binance-style close times", async () => {
  const seen: string[] = [];
  const hour = 3600;
  const raw = [3, 2, 1].map(i => [i * hour, 9 + i, 11 + i, 10 + i, 10.5 + i, 100]);
  const candles = await fetchCandles("SOLUSDT", "1h", 2, routes({ "/products/SOL-USD/candles": raw }, seen));
  assert.deepEqual(seen, ["/products/SOL-USD/candles?granularity=3600"]);
  assert.deepEqual(candles.map(c => [c.openTime, c.close, c.closeTime]), [[2 * hour * 1000, 12.5, 3 * hour * 1000 - 1], [3 * hour * 1000, 13.5, 4 * hour * 1000 - 1]]);
  await assert.rejects(fetchCandles("SOLUSDT", "4h", 10, routes({})), /Unsupported candle interval/);
  await assert.rejects(fetchCandles("SOLUSDT", "1h", 10, routes({ "/products/SOL-USD/candles": [[1, "x"]] })), /malformed/);
});

test("tickers use 24 h stats and skip markets Coinbase does not list", async () => {
  const tickers = await fetchTickers(["SOLUSDT", "AXSUSDT"], routes({
    "/products/SOL-USD/stats": { open: "100", high: "112", low: "95", last: "110", volume: "5000" },
  }));
  assert.deepEqual(tickers, [{ symbol: "SOLUSDT", price: 110, priceChangePercent: 10, volume: 5000, high: 112, low: 95 }]);
});

test("lot filters come from product increments; disabled markets are not tradeable", async () => {
  const filters = await fetchSymbolFilters(["SOLUSDT", "SEIUSDT", "NOPEUSDT"], routes({
    "/products/SOL-USD": { base_increment: "0.0001", min_market_funds: "1", status: "online", trading_disabled: false },
    "/products/SEI-USD": { base_increment: "0.1", min_market_funds: "1", status: "online", trading_disabled: true },
  }));
  assert.deepEqual(filters.get("SOLUSDT"), { trading: true, minQty: 0.0001, stepSize: "0.0001", minNotional: 1 });
  assert.equal(filters.get("SEIUSDT")?.trading, false);
  assert.equal(filters.has("NOPEUSDT"), false);
});

test("history pages backwards 300 at a time, dedupes overlaps and stops when history runs out", async () => {
  const hour = 3_600_000;
  const now = Date.UTC(2026, 11, 10, 12, 30);
  const seen: URLSearchParams[] = [];
  const fetchImpl = (async (url: string) => {
    const q = new URL(url).searchParams;
    seen.push(q);
    const start = Date.parse(q.get("start")!), end = Date.parse(q.get("end")!);
    if (seen.length > 2) return Response.json([]);
    const rows = [];
    for (let t = end; t >= start; t -= hour) rows.push([t / 1000, 1, 3, 2, 2.5, 7]);
    return Response.json(rows);
  }) as typeof fetch;
  const candles = await fetchCandleHistory("BTCUSDT", "1h", 1000, fetchImpl, now);
  assert.equal(seen.length, 3);
  assert.equal(seen[0].get("granularity"), "3600");
  assert.equal(candles.length, 600);
  assert.equal(candles.at(-1)!.openTime, Date.UTC(2026, 11, 10, 12));
  assert.ok(candles.every((c, i) => i === 0 || c.openTime - candles[i - 1].openTime === hour));
});
