import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hedgeDayMs as day, hedgeQuoteMaxAge, parseClosedDailyCandles, parseSpotPrice, parseUsdReadback, selectHedgeRange,
} from '../src/features/hedge/hedgeReadbacks.ts';

const now = Date.UTC(2026, 11, 3, 18);
const midnight = Math.floor(now / day) * day;
const ticker = (symbol, price, closeTime = now, count = 10) => ({ symbol, lastPrice: price, closeTime, count });
const candle = (daysAgo, close = '915.08') => {
  const open = midnight - daysAgo * day;
  return [open, '915', '916', '914', close, '12', open + day - 1];
};

test('USD marks require an explicit current USD spot pair and observed trades', () => {
  const data = parseUsdReadback([
    ticker('BTCUSD', '127.51'), ticker('USDTUSD', '0.971', now - 1000),
    ticker('ETHUSDT', '40'), ticker('SOLUSD', '9', now - hedgeQuoteMaxAge - 1), ticker('XRPUSD', '0.8', now, 0),
    ticker('USDUSD', '1'), ticker('USDCUSD', '0'), ticker('ADAUSD', '2', now + 120_000),
  ], now);
  assert.deepEqual(data?.marks.map(({ asset, priceUsd }) => [asset, priceUsd]), [['BTC', 127.51], ['USDT', 0.971]]);
  assert.equal(data?.asOf, new Date(now - 1000).toISOString());
  assert.equal(parseUsdReadback([ticker('BTCUSD', '40'), ticker('BTCUSD', '51')], now), null);
  assert.equal(parseUsdReadback([], now), null);
  for (const value of ['0', '-2', '', '1e9', 'Infinity', 3, null]) assert.equal(parseSpotPrice(value), null);
});

test('only well-formed completed UTC daily candles appear, with exact range windows', () => {
  const malformed = candle(3);
  malformed[6]++;
  const data = parseClosedDailyCandles([candle(65), candle(10, '902'), candle(1, '933'), candle(0), malformed, candle(2), candle(2)], 'BTCUSD', now);
  assert.equal(data?.symbol, 'BTCUSD');
  assert.deepEqual(data?.points.map(({ at, price }) => [at, price]), [[midnight - 64 * day - 1, 915.08], [midnight - 9 * day - 1, 902], [midnight - 1, 933]]);
  assert.equal(data?.asOf, new Date(midnight - 1).toISOString());
  assert.deepEqual(selectHedgeRange(data, '7D', now).points.map(p => p.price), [933]);
  assert.deepEqual(selectHedgeRange(data, '30D', now).points.map(p => p.price), [902, 933]);
  assert.equal(selectHedgeRange(data, '90D', now).points.length, 3);
  assert.equal(parseClosedDailyCandles([candle(0)], 'ETHUSD', now), null);
  assert.deepEqual(selectHedgeRange(data, '7D', now + 8 * day).points, []);
});
