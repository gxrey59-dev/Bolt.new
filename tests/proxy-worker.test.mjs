import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const workerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'cloudflare', 'binance-proxy-worker.js');
const source = readFileSync(workerPath, 'utf8');

function makeRequest(headers = new Map(), pathname = '/api/v3/ticker/price') {
  return {
    method: 'GET',
    headers: { get: (k) => headers.get(k) ?? null },
    url: `https://proxy.example.test${pathname}?symbol=BTCUSDT`,
  };
}

test('proxy worker fails closed when PROXY_SECRET is not configured', async () => {
  const mod = await import(`file://${workerPath}?t=${Date.now()}-nocase`);
  const res = await mod.default.fetch(makeRequest(), {});
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, 'Proxy not configured');
});

test('proxy worker rejects a wrong secret with 403', async () => {
  const mod = await import(`file://${workerPath}?t=${Date.now()}-wrong`);
  const res = await mod.default.fetch(makeRequest(new Map([['X-Proxy-Secret', 'nope']])), { PROXY_SECRET: 's3cret' });
  assert.equal(res.status, 403);
});

test('proxy worker rejects a missing secret with 403 even when configured', async () => {
  const mod = await import(`file://${workerPath}?t=${Date.now()}-missing`);
  const res = await mod.default.fetch(makeRequest(), { PROXY_SECRET: 's3cret' });
  assert.equal(res.status, 403);
});

test('proxy worker only forwards /api/ and /sapi/ paths', async () => {
  assert.match(source, /pathname\.startsWith\("\/api\/"\)/);
  assert.match(source, /pathname\.startsWith\("\/sapi\/"\)/);
});

test('proxy worker secret comparison is constant-time', () => {
  assert.match(source, /timingSafeEqual/);
  assert.doesNotMatch(source, /provided !== env\.PROXY_SECRET/);
});

test('proxy worker forwards only to Binance.US', () => {
  assert.match(source, /https:\/\/api\.binance\.us/);
  assert.doesNotMatch(source, /https:\/\/api\.binance\.com/);
});

test('proxy worker is read-only: write methods get 405 and never reach Binance', async () => {
  const mod = await import(`file://${workerPath}?t=${Date.now()}-readonly`);
  const realFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = async () => { upstreamCalls += 1; return new Response('{}'); };
  try {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      for (const pathname of ['/api/v3/order', '/sapi/v1/capital/withdraw/apply']) {
        const request = { ...makeRequest(new Map([['X-Proxy-Secret', 's3cret']]), pathname), method };
        const res = await mod.default.fetch(request, { PROXY_SECRET: 's3cret' });
        assert.equal(res.status, 405, `${method} ${pathname}`);
      }
    }
    assert.equal(upstreamCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('proxy worker forwards an authorized GET to Binance.US as a GET', async () => {
  const mod = await import(`file://${workerPath}?t=${Date.now()}-get`);
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => { seen.push({ url: String(url), method: options.method, body: options.body }); return new Response('{"ok":true}'); };
  try {
    const res = await mod.default.fetch(makeRequest(new Map([['X-Proxy-Secret', 's3cret']])), { PROXY_SECRET: 's3cret' });
    assert.equal(res.status, 200);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].method, 'GET');
    assert.equal(seen[0].body, undefined);
    assert.match(seen[0].url, /^https:\/\/api\.binance\.us\/api\/v3\/ticker\/price/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('proxy worker source can no longer forward a request body or non-GET method', () => {
  assert.doesNotMatch(source, /method:\s*request\.method/);
  assert.doesNotMatch(source, /fetchOptions\.body/);
});
