import test from 'node:test';
import assert from 'node:assert/strict';
import { coinbaseCandlesAsKlines, coinbaseCandlePath, coinbaseProductId, coinbaseTickerAsQuote, readCoinbaseQuotes } from '../src/features/hedge/publicMarketRead.ts';
import { parseClosedDailyCandles, parseUsdReadback } from '../src/features/hedge/hedgeReadbacks.ts';
import { coinbaseBalancesAsHedge } from '../src/features/hedge/coinbaseBalances.ts';
import { coinbaseHourlyRows, verifyHedgeMarket } from '../src/features/hedgePowers/market.ts';

const day = 86_400_000;
const hour = 3_600_000;

test('product ids and candle paths target Coinbase Exchange', () => {
  assert.equal(coinbaseProductId('BTCUSD'), 'BTC-USD');
  assert.throws(() => coinbaseProductId('BTCUSDT'));
  const path = coinbaseCandlePath('SOLUSD', 86_400, Date.UTC(2026, 0, 1), Date.UTC(2026, 3, 1));
  assert.equal(path, 'products/SOL-USD/candles?granularity=86400&start=2026-01-01T00%3A00%3A00.000Z&end=2026-04-01T00%3A00%3A00.000Z');
});

test('Coinbase daily candles feed the existing closed-candle verifier and drop the still-open day', () => {
  const today = Date.UTC(2026, 11, 9);
  const now = today + 5 * hour;
  const raw = [
    [today / 1000, 90, 110, 100, 105, 3],               // today: still open, must be dropped
    [(today - day) / 1000, 90, 110, 100, 101.25, 3],
    [(today - 2 * day) / 1000, 90, 110, 100, 99.5, 0],  // no volume: adapter marks untraded
    [(today - 3 * day) / 1000, 0.00000001, 2, 1, 0.00000005, 1],
  ];
  const rows = coinbaseCandlesAsKlines(raw, day);
  assert.deepEqual(rows[0], [today - 3 * day, '1', '2', '0.00000001', '0.00000005', '1', today - 2 * day - 1, '0', 1]);
  const snapshot = parseClosedDailyCandles(rows, 'BTCUSD', now);
  assert.deepEqual(snapshot.points.map(point => point.price), [0.00000005, 99.5, 101.25]);
  assert.equal(coinbaseCandlesAsKlines([[1, 'x', 2, 3, 4, 5]], day), null);
  assert.equal(coinbaseCandlesAsKlines({ message: 'NotFound' }, day), null);
});

test('hourly Coinbase rows keep only the closed window and fail closed on a gap', () => {
  const boundary = Date.UTC(2026, 11, 4, 10);
  const full = Array.from({ length: 170 }, (_, i) => [(boundary - (169 - i) * hour) / 1000, 99, 102, 100, 100 + (i % 2), 5]).reverse();
  const rows = coinbaseHourlyRows(full, boundary);
  assert.equal(rows.length, 169);
  assert.equal(verifyHedgeMarket(rows, rows, boundary + 60_000).state, 'verified');
  const gapped = coinbaseHourlyRows(full.filter((_, i) => i !== 40), boundary);
  assert.equal(verifyHedgeMarket(gapped, rows, boundary + 60_000).state, 'unavailable');
});

test('tickers become fresh USD marks; stale or unknown markets are skipped, not invented', async t => {
  const now = Date.UTC(2026, 11, 9, 12);
  t.mock.method(Date, 'now', () => now);
  const tickers = {
    'BTC-USD': { price: '92000.5', time: new Date(now - 2_000).toISOString() },
    'ETH-USD': { price: '3100.25', time: new Date(now - 2 * day).toISOString() },
  };
  t.mock.method(globalThis, 'fetch', async url => {
    const product = /products\/([A-Z0-9]+-USD)\/ticker$/.exec(new URL(url).pathname)?.[1];
    return tickers[product] ? Response.json(tickers[product]) : new Response('{"message":"NotFound"}', { status: 404 });
  });
  const rows = await readCoinbaseQuotes(['BTC', 'ETH', 'NOPE', 'USD', 'BTC']);
  assert.deepEqual(rows.map(row => [row.symbol, row.count]), [['BTCUSD', 1], ['ETHUSD', 0]]);
  const marks = parseUsdReadback(rows, now).marks;
  assert.deepEqual(marks.map(mark => [mark.asset, mark.priceUsd]), [['BTC', 92000.5]]);
  assert.equal(coinbaseTickerAsQuote('BTCUSD', null, now).count, 0);
});

test('exchange-balances payload maps to portfolio balances only when Coinbase is ready', () => {
  const ready = { ok: true, exchanges: [{ exchange: 'coinbase', status: 'ready' }], balances: [{ exchange: 'coinbase', asset: 'BTC', free: '0.5', locked: '0.25', total: '0.75' }] };
  assert.deepEqual(coinbaseBalancesAsHedge(ready), [{ asset: 'BTC', free: 0.5, locked: 0.25 }]);
  assert.equal(coinbaseBalancesAsHedge({ ...ready, exchanges: [{ exchange: 'coinbase', status: 'unavailable' }] }), null);
  assert.equal(coinbaseBalancesAsHedge({ ...ready, balances: [{ ...ready.balances[0], free: '1e-8' }] }), null);
  assert.equal(coinbaseBalancesAsHedge({ ...ready, balances: [{ ...ready.balances[0], exchange: 'binance_us' }] }), null);
});
