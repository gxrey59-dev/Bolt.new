import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchOperatorRequest } from './operatorTransport.ts';

const dashboard = 'binance-feed/dashboard-data';
function request(path = dashboard, init: RequestInit = {}, token = 'operator-a') {
  return fetchOperatorRequest(path, 'https://example.test/' + path, token, new Headers(), init);
}

test('widgets share one recovery attempt, its deadline, and independent copies of fresh data', async t => {
  const signals: (AbortSignal | null | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    signals.push(options.signal);
    return signals.length === 1 ? new Response(null, { status: 503 }) : new Response('fresh');
  });
  const results = await Promise.all([request(), request()]);
  assert.deepEqual(await Promise.all(results.map(response => response.text())), ['fresh', 'fresh']);
  assert.equal(signals.length, 2);
  assert.ok(signals[0] instanceof AbortSignal);
  assert.equal(signals[0], signals[1]);
});

test('transient network failure retries once and returns the final failure to the caller', async t => {
  let firstAttempt = true;
  const http = t.mock.method(globalThis, 'fetch', async () => {
    if (firstAttempt) {
      firstAttempt = false;
      throw new TypeError('network unavailable');
    }
    return new Response('offline', { status: 504 });
  });
  const response = await request('binance-feed/positions');
  assert.equal(response.status, 504);
  assert.equal(await response.text(), 'offline');
  assert.equal(http.mock.callCount(), 2);
});

test('denials, client errors and server-directed cooldowns retain their original responses', async t => {
  for (const [status, headers] of [
    [401, {}], [403, {}], [404, {}], [429, {}], [503, { 'Retry-After': '30' }],
  ] as [number, HeadersInit][]) {
    const http = t.mock.method(globalThis, 'fetch', async () => new Response('unavailable', { status, headers }));
    assert.equal((await request()).status, status);
    assert.equal(http.mock.callCount(), 1);
    http.mock.restore();
  }
});

test('mutation verbs, unlisted routes, and reads with custom headers are never replayed', async t => {
  const http = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const cases: [string, RequestInit][] = [
    [dashboard, { method: 'POST', body: '{}' }],
    ['nitrous', { method: 'POST' }],
    ['binance-feed/scan', {}],
    ['binance-account/overview', {}],
    [dashboard, { headers: { 'X-Special': '1' } }],
  ];
  for (const [path, init] of cases) assert.equal((await request(path, init)).status, 503);
  assert.equal(http.mock.callCount(), cases.length);
});

test('expiry during the recovery pause prevents a second request', async t => {
  const budget = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    assert.equal(ms, 20_000);
    return budget.signal;
  });
  const http = t.mock.method(globalThis, 'fetch', async () => {
    setTimeout(() => budget.abort(), 5);
    return new Response(null, { status: 502 });
  });
  await assert.rejects(request('binance-feed/sprint-data'), { name: 'AbortError' });
  assert.equal(timeout.mock.callCount(), 1);
  assert.equal(http.mock.callCount(), 1);
});

test('portfolio and balance panel share one Coinbase balance read per operator, never retried', async t => {
  const http = t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}'));
  const [first, second] = await Promise.all([request('exchange-balances/balances'), request('exchange-balances/balances')]);
  assert.deepEqual([await first.text(), await second.text()], ['{"ok":true}', '{"ok":true}']);
  assert.equal(http.mock.callCount(), 1);
  await Promise.all([request('exchange-balances/balances', {}, 'operator-a'), request('exchange-balances/balances', {}, 'operator-b')]);
  assert.equal(http.mock.callCount(), 3, 'Different sessions never share a balance read');
  http.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await request('exchange-balances/balances')).status, 503);
  assert.equal(http.mock.callCount(), 4, 'Exchange balance reads are not replayed');
});
