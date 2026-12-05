import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac, generateKeyPairSync, verify } from 'node:crypto';
import {
  addDecimal, collectBalances, normalizeDecimal, readBinanceUs, readCoinbase,
  type IntakeDeps,
} from '../supabase/functions/_shared/exchangeIntake.ts';

const NOW = Date.parse('2026-12-05T10:00:00Z');

interface Call { url: URL; method: string; headers: Record<string, string> }
type Reply = { status?: number; body?: unknown; raw?: string } | Error;

/** Fake fetch that records every call and answers by path, in order per path. */
function fakeExchange(routes: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) } });
    const queue = routes[url.pathname];
    const reply = queue?.shift();
    if (!reply) throw new Error(`unexpected request ${url.pathname}`);
    if (reply instanceof Error) throw reply;
    const text = reply.raw ?? JSON.stringify(reply.body);
    return new Response(text, { status: reply.status ?? 200 });
  }) as typeof fetch;
  const deps: IntakeDeps = { fetch: fetchImpl, now: () => NOW };
  return { calls, deps };
}

const binanceCreds = { apiKey: 'binance-read-key-abc123', secretKey: 'binance-secret-xyz789' };

function ed25519Creds() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    creds: { keyName: 'organizations/org-1/apiKeys/key-1', privateKey: Buffer.concat([seed, pub]).toString('base64') },
    publicKey,
  };
}

function decodeJwt(token: string) {
  const [h, p, s] = token.split('.');
  const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return { header: json(h), claims: json(p), input: `${h}.${p}`, signature: Buffer.from(s, 'base64url') };
}

const viewOnly = { body: { can_view: true, can_trade: false, can_transfer: false, portfolio_uuid: 'p1' } };

// --- exact decimals -------------------------------------------------------------

test('decimals stay exact: no float drift, zeros trimmed, malformed values rejected', () => {
  assert.equal(addDecimal('0.1', '0.2'), '0.3');
  assert.equal(addDecimal('30.49999999', '0.00000001'), '30.5');
  assert.equal(addDecimal('123456789012345678.12345678', '1'), '123456789012345679.12345678');
  assert.equal(normalizeDecimal('0030.50000000'), '30.5');
  assert.equal(normalizeDecimal('0.00000000'), '0');
  for (const bad of ['-1', '1e-8', 'NaN', '', '1.', '.5', 12 as unknown as string]) {
    assert.throws(() => normalizeDecimal(bad), { name: 'IntakeError', reason: 'invalid_response' } as object);
  }
});

// --- Binance.US -----------------------------------------------------------------

test('Binance.US: signed read-only GET, normalized schema, exact totals, zero balances dropped', async () => {
  const { calls, deps } = fakeExchange({
    '/api/v3/account': [{ body: { canTrade: true, balances: [
      { asset: 'USDT', free: '30.50000000', locked: '0.00000000' },
      { asset: 'BTC', free: '0.00012345', locked: '0.00000005' },
      { asset: 'ETH', free: '0.00000000', locked: '0.00000000' },
    ] } }],
  });
  const balances = await readBinanceUs(binanceCreds, deps);
  assert.deepEqual(balances, [
    { exchange: 'binance_us', asset: 'BTC', free: '0.00012345', locked: '0.00000005', total: '0.0001235' },
    { exchange: 'binance_us', asset: 'USDT', free: '30.5', locked: '0', total: '30.5' },
  ]);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.method, 'GET');
  assert.equal(call.url.origin, 'https://api.binance.us');
  assert.equal(call.headers['X-MBX-APIKEY'], binanceCreds.apiKey);
  const signature = call.url.searchParams.get('signature');
  const unsigned = new URLSearchParams(call.url.search);
  unsigned.delete('signature');
  assert.equal(signature, createHmac('sha256', binanceCreds.secretKey).update(unsigned.toString()).digest('hex'));
  assert.equal(call.url.searchParams.get('timestamp'), String(NOW));
  assert.ok(!call.url.search.includes(binanceCreds.secretKey), 'secret never leaves the process');
});

test('Binance.US: missing keys report not_configured without touching the network', async () => {
  const { calls, deps } = fakeExchange({});
  await assert.rejects(readBinanceUs({ apiKey: 'only-half' }, deps), { reason: 'not_configured' } as object);
  assert.equal(calls.length, 0);
});

const failureCases: [string, Reply, string][] = [
  ['rejected key', { status: 401, body: { code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' } }, 'auth_failed'],
  ['IP not allow-listed', { status: 403, raw: 'Forbidden' }, 'auth_failed'],
  ['rate limit', { status: 429, body: { msg: 'Too many requests' } }, 'rate_limited'],
  ['IP ban', { status: 418, body: { msg: 'banned' } }, 'rate_limited'],
  ['exchange outage', { status: 503, raw: '<html>down</html>' }, 'exchange_error'],
  ['non-JSON body', { raw: 'not json' }, 'invalid_response'],
  ['missing balance list', { body: { canTrade: true } }, 'invalid_response'],
  ['float balance', { body: { balances: [{ asset: 'BTC', free: 0.1, locked: '0' }] } }, 'invalid_response'],
  ['negative balance', { body: { balances: [{ asset: 'BTC', free: '-1', locked: '0' }] } }, 'invalid_response'],
  ['bad asset code', { body: { balances: [{ asset: '<script>', free: '1', locked: '0' }] } }, 'invalid_response'],
  ['timeout', Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'timeout'],
  ['network failure', new TypeError('fetch failed'), 'network_error'],
];

for (const [label, reply, reason] of failureCases) {
  test(`Binance.US failure → ${reason} (${label})`, async () => {
    const { deps } = fakeExchange({ '/api/v3/account': [reply] });
    await assert.rejects(readBinanceUs(binanceCreds, deps), { name: 'IntakeError', reason } as object);
  });
}

test('error details never echo credentials back', async () => {
  const { deps } = fakeExchange({ '/api/v3/account': [{ status: 401, body: { msg: `bad key ${binanceCreds.apiKey} / ${binanceCreds.secretKey}` } }] });
  const result = await collectBalances({ binanceUs: binanceCreds, coinbase: {} }, deps);
  const text = JSON.stringify(result);
  assert.ok(!text.includes(binanceCreds.apiKey) && !text.includes(binanceCreds.secretKey), text);
  assert.match(result.exchanges[0].detail ?? '', /\[redacted\]/);
});

// --- Coinbase -------------------------------------------------------------------

test('Coinbase (Ed25519 key): verified view-only key, valid EdDSA JWT per request, paginated accounts merged', async () => {
  const { creds, publicKey } = ed25519Creds();
  const { calls, deps } = fakeExchange({
    '/api/v3/brokerage/key_permissions': [viewOnly],
    '/api/v3/brokerage/accounts': [
      { body: { accounts: [
        { currency: 'USD', available_balance: { value: '12.34', currency: 'USD' }, hold: { value: '0.66', currency: 'USD' } },
        { currency: 'DOGE', available_balance: { value: '0', currency: 'DOGE' }, hold: { value: '0', currency: 'DOGE' } },
      ], has_next: true, cursor: 'page-2' } },
      { body: { accounts: [
        { currency: 'BTC', available_balance: { value: '0.0001', currency: 'BTC' }, hold: { value: '0', currency: 'BTC' } },
      ], has_next: false, cursor: '' } },
    ],
  });
  const { balances, readOnlyVerified } = await readCoinbase(creds, deps);
  assert.equal(readOnlyVerified, true);
  assert.deepEqual(balances, [
    { exchange: 'coinbase', asset: 'BTC', free: '0.0001', locked: '0', total: '0.0001' },
    { exchange: 'coinbase', asset: 'USD', free: '12.34', locked: '0.66', total: '13' },
  ]);
  assert.deepEqual(calls.map(c => `${c.method} ${c.url.pathname}${c.url.search}`), [
    'GET /api/v3/brokerage/key_permissions',
    'GET /api/v3/brokerage/accounts?limit=250',
    'GET /api/v3/brokerage/accounts?limit=250&cursor=page-2',
  ]);
  for (const call of calls) {
    const jwt = decodeJwt(call.headers.Authorization.replace('Bearer ', ''));
    assert.equal(jwt.header.alg, 'EdDSA');
    assert.equal(jwt.header.kid, creds.keyName);
    assert.match(jwt.header.nonce, /^[0-9a-f]{32}$/);
    assert.equal(jwt.claims.sub, creds.keyName);
    assert.equal(jwt.claims.iss, 'cdp');
    assert.equal(jwt.claims.exp - jwt.claims.nbf, 120);
    assert.equal(jwt.claims.uri, `GET api.coinbase.com${call.url.pathname}`, 'uri claim excludes the query string');
    assert.ok(verify(null, Buffer.from(jwt.input), publicKey, jwt.signature), 'signature verifies with the public key');
  }
});

test('Coinbase (legacy ECDSA "EC PRIVATE KEY" PEM with escaped newlines): ES256 JWT verifies', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = String(privateKey.export({ format: 'pem', type: 'sec1' })).replace(/\n/g, '\\n');
  const { calls, deps } = fakeExchange({
    '/api/v3/brokerage/key_permissions': [viewOnly],
    '/api/v3/brokerage/accounts': [{ body: { accounts: [], has_next: false } }],
  });
  const result = await readCoinbase({ keyName: 'organizations/o/apiKeys/k', privateKey: pem }, deps);
  assert.deepEqual(result.balances, []);
  const jwt = decodeJwt(calls[0].headers.Authorization.replace('Bearer ', ''));
  assert.equal(jwt.header.alg, 'ES256');
  assert.ok(verify('sha256', Buffer.from(jwt.input), { key: publicKey, dsaEncoding: 'ieee-p1363' }, jwt.signature));
});

for (const perms of [{ can_trade: true, can_transfer: false }, { can_trade: false, can_transfer: true }]) {
  test(`Coinbase refuses a key with ${perms.can_trade ? 'trade' : 'transfer'} permission before reading balances`, async () => {
    const { creds } = ed25519Creds();
    const { calls, deps } = fakeExchange({ '/api/v3/brokerage/key_permissions': [{ body: { can_view: true, ...perms } }] });
    await assert.rejects(readCoinbase(creds, deps), { reason: 'key_not_read_only' } as object);
    assert.equal(calls.length, 1, 'accounts were never requested');
  });
}

test('Coinbase: invalid private key → not_configured, no request sent', async () => {
  const { calls, deps } = fakeExchange({});
  await assert.rejects(readCoinbase({ keyName: 'k', privateKey: 'definitely-not-a-key' }, deps), { reason: 'not_configured' } as object);
  assert.equal(calls.length, 0);
});

test('Coinbase: more accounts promised without a cursor → invalid_response', async () => {
  const { creds } = ed25519Creds();
  const { deps } = fakeExchange({
    '/api/v3/brokerage/key_permissions': [viewOnly],
    '/api/v3/brokerage/accounts': [{ body: { accounts: [], has_next: true } }],
  });
  await assert.rejects(readCoinbase(creds, deps), { reason: 'invalid_response' } as object);
});

// --- aggregate endpoint result ---------------------------------------------------

test('both exchanges up → status ok, every request was a GET', async () => {
  const { creds } = ed25519Creds();
  const { calls, deps } = fakeExchange({
    '/api/v3/account': [{ body: { balances: [{ asset: 'USDT', free: '30.5', locked: '0' }] } }],
    '/api/v3/brokerage/key_permissions': [viewOnly],
    '/api/v3/brokerage/accounts': [{ body: { accounts: [{ currency: 'USDC', available_balance: { value: '1' }, hold: { value: '0' } }], has_next: false } }],
  });
  const result = await collectBalances({ binanceUs: binanceCreds, coinbase: creds }, deps);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.balances.map(b => `${b.exchange}:${b.asset}:${b.total}`), ['binance_us:USDT:30.5', 'coinbase:USDC:1']);
  assert.deepEqual(result.exchanges.map(e => [e.exchange, e.readOnlyVerified]), [['binance_us', false], ['coinbase', true]]);
  assert.match(result.exchanges[0].detail ?? '', /confirm this key is read-only/);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('one exchange down → partial; the failed exchange contributes no balances', async () => {
  const { deps } = fakeExchange({ '/api/v3/account': [{ body: { balances: [{ asset: 'USDT', free: '30.5', locked: '0' }] } }] });
  const result = await collectBalances({ binanceUs: binanceCreds, coinbase: {} }, deps);
  assert.equal(result.status, 'partial');
  const coinbase = result.exchanges.find(e => e.exchange === 'coinbase')!;
  assert.deepEqual([coinbase.status, coinbase.reason, coinbase.balances], ['unavailable', 'not_configured', []]);
  assert.ok(result.balances.every(b => b.exchange === 'binance_us'));
});

test('both exchanges down → unavailable with reasons and zero balances (never simulated)', async () => {
  const { deps } = fakeExchange({ '/api/v3/account': [new TypeError('fetch failed')] });
  const result = await collectBalances({ binanceUs: binanceCreds, coinbase: {} }, deps);
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.balances, []);
  assert.deepEqual(result.exchanges.map(e => [e.exchange, e.status, e.reason]), [
    ['binance_us', 'unavailable', 'network_error'],
    ['coinbase', 'unavailable', 'not_configured'],
  ]);
});
