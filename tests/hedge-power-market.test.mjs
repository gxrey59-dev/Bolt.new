import test from 'node:test';
import assert from 'node:assert/strict';
import { loadHedgeMarket, verifyHedgeMarket } from '../src/features/hedgePowers/market.ts';

const hour = 3_600_000;
const boundary = Date.UTC(2026, 11, 4, 10);
const now = boundary + 30 * 60_000;
function rows(start, price, scale = 1) {
  return Array.from({ length: 169 }, (_, i) => {
    const openTime = start - (169 - i) * hour;
    return [openTime, String(price(i) * scale), String(price(i) * scale + 2), String(price(i) * scale - 1),
      String(price(i) * scale), '20.00', openTime + hour - 1, '2000.00', 12];
  });
}
const price = i => i % 2 === 0 ? 100 : 105;
/** Coinbase shape: [time(s), low, high, open, close, volume] numbers, newest first. */
function coinbaseRows(start, priceAt, scale = 1) {
  return Array.from({ length: 169 }, (_, i) => {
    const openTime = start - (169 - i) * hour;
    const p = priceAt(i) * scale;
    return [openTime / 1000, p - 1, p + 2, p, p, 20];
  }).reverse();
}

function closeTo(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`); }

test('verified market exposes both dated market sources and 168 aligned decimal returns', () => {
  const btc = rows(boundary, price);
  const verified = verifyHedgeMarket(btc, rows(boundary, price, 2), now);
  assert.equal(verified.state, 'verified');
  assert.equal(verified.observedAt, new Date(boundary).toISOString());
  assert.equal(verified.fetchedAt, new Date(now).toISOString());
  assert.equal(verified.intervalMs, hour);
  assert.equal(verified.bars.length, 169);
  assert.equal(verified.returns.length, 168);
  assert.equal(verified.bars.at(-1).closeTime, boundary);
  assert.equal(verified.returns[0].closeTime, verified.bars[1].closeTime);
  closeTo(verified.returns[0].btc, 0.05);
  closeTo(verified.returns[1].eth, 100 / 105 - 1);
  assert.notEqual(verified.sources[0], verified.sources[1]);
  for (const [asset, url] of Object.entries(verified.sourceUrls)) {
    const target = new URL(url);
    assert.equal(target.origin + target.pathname, `https://api.exchange.coinbase.com/products/${asset.toUpperCase()}-USD/candles`);
    assert.equal(target.searchParams.get('granularity'), '3600');
    assert.equal(target.searchParams.get('start'), new Date(boundary - 169 * hour).toISOString());
    assert.equal(target.searchParams.get('end'), new Date(boundary - hour).toISOString());
  }
  // Mutation of the source or of any published value cannot change the observation.
  btc[0][4] = '999';
  assert.equal(verified.bars[0].btc.close, 100);
  for (const value of [verified, verified.bars, verified.bars[0], verified.bars[0].btc,
    verified.returns, verified.returns[0], verified.statistics, verified.sources, verified.sourceUrls]) {
    assert.ok(Object.isFrozen(value));
  }
});

test('covariance, beta, correlation and equal-weight volatility match sample hourly estimates', () => {
  const { statistics } = verifyHedgeMarket(rows(boundary, price), rows(boundary, price, 2), now);
  const up = 105 / 100 - 1, down = 100 / 105 - 1;
  const mean = (up + down) / 2;
  const expected = 84 * ((up - mean) ** 2 + (down - mean) ** 2) / 167;
  for (const name of ['btcVariance', 'ethVariance', 'covariance']) closeTo(statistics[name], expected);
  for (const name of ['btcBetaToEth', 'ethBetaToBtc', 'correlation']) closeTo(statistics[name], 1);
  closeTo(statistics.equalWeightVolatility, Math.sqrt(expected));
  const flat = verifyHedgeMarket(rows(boundary, price), rows(boundary, () => 130), now).statistics;
  assert.equal(flat.btcBetaToEth, null);
  assert.equal(flat.ethBetaToBtc, 0);
  assert.equal(flat.correlation, null);
  closeTo(flat.equalWeightVolatility, Math.sqrt(expected) / 2);
});

test('missing, stale, unaligned, duplicated, future, untraded, and malformed bars fail closed', () => {
  const good = rows(boundary, price);
  const variants = [null, {}, good.slice(0, -1), [...good, good[168]], good.toReversed(), rows(boundary - hour, price), rows(boundary + hour, price)];
  for (const [index, value] of [[0, good[0][0]], [1, '0'], [2, '80'], [3, '110'], [4, 100], [4, 'NaN'],
    [5, '0'], [5, '-4'], [6, good[1][6] + 1], [8, 0], [8, '3']]) {
    const bad = structuredClone(good);
    bad[1][index] = value;
    variants.push(bad);
  }
  for (const candidate of variants) {
    const snapshot = verifyHedgeMarket(good, candidate, now);
    assert.equal(snapshot.state, 'unavailable');
    assert.match(snapshot.reason, /ETH\/USD/);
    assert.equal('returns' in snapshot, false);
  }
});

test('public loader fails closed on HTTP errors, retries safely, coalesces both legs, and reuses only the same UTC close', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const calls = [];
  let offline = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    const product = /^\/products\/(BTC|ETH)-USD\/candles$/.exec(target.pathname)?.[1];
    assert.equal(target.origin, 'https://api.exchange.coinbase.com');
    assert.ok(product);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.body, undefined);
    assert.equal(options.headers, undefined);
    calls.push(product + 'USD');
    if (offline) return new Response('Unavailable', { status: 503 });
    const current = Math.floor(clock / hour) * hour;
    assert.equal(target.searchParams.get('end'), new Date(current - hour).toISOString());
    return Response.json(coinbaseRows(current, price));
  });
  assert.equal((await loadHedgeMarket()).state, 'unavailable');
  offline = false;
  const [first, second] = await Promise.all([loadHedgeMarket(), loadHedgeMarket()]);
  assert.equal(first.state, 'verified');
  assert.deepEqual(first, second);
  assert.deepEqual(calls.toSorted(), ['BTCUSD', 'BTCUSD', 'ETHUSD', 'ETHUSD']);
  const previous = calls.length;
  assert.deepEqual(await loadHedgeMarket(), first);
  assert.equal(calls.length, previous);
  clock += hour;
  offline = true;
  const expired = await loadHedgeMarket();
  assert.equal(expired.state, 'unavailable');
  assert.equal('bars' in expired, false);
  await assert.rejects(loadHedgeMarket(AbortSignal.abort()), { name: 'AbortError' });
});
