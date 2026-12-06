import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDeckServer } from './index.mjs';
import { createAdapters } from './adapters.mjs';

async function fixture(t, options = {}) {
  const dist = await mkdtemp(join(tmpdir(), 'rise-deck-'));
  await writeFile(join(dist, 'index.html'), 'STATIC-DECK');
  const server = createDeckServer({ dist, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
    await rm(dist, { recursive: true, force: true });
  });
  return 'http://127.0.0.1:' + server.address().port;
}

const post = (url, value, headers = {}) => fetch(url, {
  method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(value),
});

test('standalone static deck has no SPA routing and never exposes runtime secrets', async t => {
  const base = await fixture(t, { env: { STRIPE_KEY: 'private-fixture', MOCK: 'TRUE' } });
  assert.equal(await (await fetch(base)).text(), 'STATIC-DECK');
  assert.equal((await fetch(base + '/wallets')).status, 404);
  const script = await (await fetch(base + '/env.js')).text();
  assert.equal(script, 'window.__ENV__ = Object.freeze({"MOCK":false});\n');
  const status = await (await fetch(base + '/api/status')).json();
  assert.deepEqual(status.adapters.base.missing, ['BASE_RPC', 'SETTLER_KEY']);
  assert.deepEqual(status.adapters.music.missing, ['MUSIC_API_URL', 'MUSIC_API_KEY']);
  assert.equal(status.adapters.stripe.state, 'UNAVAILABLE');
  assert.equal(JSON.stringify(status).includes('private-fixture'), false);
  assert.equal((await post(base + '/api/action', { action: 'record-incident' })).status, 403);
});

test('MOCK isolates all adapters, requires two-step confirmation, and logs the override once', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'rise-audit-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const audit = join(dir, 'override.log');
  const env = { MOCK: 'true', DECK_AUDIT_FILE: audit };
  const mustNotCall = () => { assert.fail('MOCK cannot contact providers'); };
  const base = await fixture(t, { env, adapters: createAdapters(env, { fetchGateway: mustNotCall, createClient: mustNotCall }) });
  assert.match(await (await fetch(base + '/env.js')).text(), /"MOCK":true/);
  const statuses = await (await fetch(base + '/api/status')).json();
  assert.ok(Object.values(statuses.adapters).every(adapter => adapter.state === 'MOCK'));
  const action = { action: 'purchase-credits', input: { overrideReason: 'check the mock workflow' }, override: true };
  assert.equal((await post(base + '/api/action', action)).status, 409);
  assert.equal((await post(base + '/api/action/confirm', { ...action, input: {} })).status, 400);
  const tokenResponse = await (await post(base + '/api/action/confirm', action)).json();
  const { confirmationToken } = tokenResponse;
  assert.equal(typeof confirmationToken, 'string');
  const tampered = { ...action, input: { ...action.input, pack: 'different' }, confirmationToken };
  assert.equal((await post(base + '/api/action', tampered)).status, 409);
  const result = await (await post(base + '/api/action', { ...action, confirmationToken })).json();
  assert.equal(result.state, 'MOCK');
  assert.equal((await post(base + '/api/action', { ...action, confirmationToken })).status, 409);
  const line = JSON.parse((await readFile(audit, 'utf8')).trim());
  assert.equal(line.mode, 'MOCK');
  assert.equal(line.reason, action.input.overrideReason);
  const { snapshot } = await (await fetch(base + '/api/snapshot')).json();
  assert.equal(snapshot.runbook.audit.length, 1);
  assert.equal(snapshot.ledger, undefined);
});

test('live snapshots require authentication and the upstream confirmed watermark', async t => {
  const env = { DECK_USER: 'ops', DECK_PASSWORD: 'local-test', DECK_API_URL: 'https://operator.invalid', DECK_API_TOKEN: 'private' };
  let confirmed = false;
  const fetchGateway = async (_url, _token, path) => {
    if (path === '/status') return { ready: true };
    assert.equal(path, '/snapshot');
    return { confirmed, snapshot: { house: { metrics: { 'Available balance': '10 USDC' } } } };
  };
  const base = await fixture(t, { env, adapters: createAdapters(env, { fetchGateway }), fetchGateway });
  assert.equal((await fetch(base + '/api/snapshot')).status, 401);
  const auth = { Authorization: 'Basic ' + Buffer.from('ops:local-test').toString('base64') };
  const unconfirmed = await (await fetch(base + '/api/snapshot', { headers: auth })).json();
  assert.equal(unconfirmed.snapshot, null);
  confirmed = true;
  const live = await (await fetch(base + '/api/snapshot', { headers: auth })).json();
  assert.equal(live.snapshot.house.metrics['Available balance'], '10 USDC');
  assert.equal((await post(base + '/api/action', { action: 'record-incident' }, { ...auth, Origin: 'https://other.invalid' })).status, 403);
});

test('SSE sends an authoritative event envelope and no seed rows', async t => {
  const base = await fixture(t, { env: { MOCK: 'true' } });
  const controller = new AbortController();
  const response = await fetch(base + '/api/stream', { signal: controller.signal });
  const reader = response.body.getReader();
  let message = '';
  try {
    for (let i = 0; i < 3 && !message.includes('event: snapshot'); i++) {
      const { done, value } = await reader.read();
      if (done) break;
      message += Buffer.from(value).toString('utf8');
    }
    assert.match(message, /event: snapshot/);
    assert.match(message, /"snapshot":\{\}/);
  } finally { controller.abort(); }
});
