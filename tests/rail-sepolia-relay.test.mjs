import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import worker, { RehearsalRelay } from '../wallet-policy/sepolia/relay-worker.mjs';

const origin = 'https://rise-sepolia-rehearsal.gxrey-59.workers.dev';
const token = 'a'.repeat(64);
const auth = { authorization: `Bearer ${token}` };
const v2 = { ...auth, 'x-rise-relay-protocol': '2' };

function relay() {
  const object = new RehearsalRelay();
  const env = { PILOT_RELAY_ORIGIN: origin, PILOT_RELAY_TOKEN_HASH: createHash('sha256').update(token).digest('hex'), PILOT_RELAY: {
    idFromName: value => value,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  } };
  const call = (path, init = {}) => worker.fetch(new Request(origin + path, init), env);
  const poll = methodAuth => call('/__agent/poll', { method: 'POST', headers: methodAuth });
  const reply = value => call('/__agent/reply', { method: 'POST', headers: auth, body: JSON.stringify(value) });
  return { call, poll, reply, env };
}

test('relay rejects unauthorized polling, rejects other paths and fails closed without a local agent', async () => {
  const r = relay();
  assert.equal((await r.poll({ authorization: 'Bearer ' + 'b'.repeat(64) })).status, 404);
  assert.equal((await r.call('/__agent/poll', { headers: auth })).status, 404);
  assert.equal((await r.call('/reconcile?unexpected')).status, 404);
  assert.equal((await r.call('/wallet-keys')).status, 404);
  assert.equal((await worker.fetch(new Request('https://other.example.org/reconcile'), r.env)).status, 404);
  const denied = await r.call('/reconcile');
  assert.equal(denied.status, 503);
  assert.equal(denied.headers.has('payment-required'), false);
  assert.equal((await denied.json()).reject, 'local_runner_unavailable');
});

test('relay forwards only allowed request and response fields, one live job at a time', async () => {
  const r = relay();
  assert.equal((await r.poll(auth)).status, 204);
  const waiting = r.call('/reconcile', { headers: { 'x-forwarded-host': 'bad.example.org', cookie: 'private' } });
  await setImmediate();
  assert.equal((await r.call('/reconcile')).status, 503);
  const job = await (await r.poll(auth)).json();
  assert.equal(job.method, 'GET');
  assert.deepEqual(job.headers, {});
  assert.equal((await r.poll(auth)).status, 204);
  assert.equal((await r.reply({ id: 'wrong-id' })).status, 409);
  const body = '{"environment":"SANDBOX", "x402Version":2}';
  assert.equal((await r.reply({ id: job.id, status: 402, body, headers: { 'payment-required': 'YQ==', 'content-type': 'application/json', 'set-cookie': 'private' } })).status, 200);
  const actual = await waiting;
  assert.equal(actual.status, 402);
  assert.equal(actual.headers.get('payment-required'), 'YQ==');
  assert.equal(actual.headers.has('set-cookie'), false);
  assert.equal(await actual.text(), body);

  const paidBody = '{"expected":[{"id":"a"}]}';
  const paid = r.call('/reconcile', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': 'YQ==', cookie: 'private' }, body: paidBody });
  await setImmediate();
  const accepted = await (await r.poll(auth)).json();
  assert.deepEqual(accepted.headers, { 'content-type': 'application/json', 'payment-signature': 'YQ==' });
  assert.equal(accepted.body, paidBody);
  assert.equal((await r.reply({ id: accepted.id, status: 202, body: '{}', headers: { 'retry-after': '12' } })).status, 200);
  const pending = await paid;
  assert.equal(pending.status, 202);
  assert.equal(pending.headers.get('retry-after'), '12');
});

test('relay refuses payment header and body types or sizes outside the pilot contract', async () => {
  const r = relay();
  assert.equal((await r.call('/reconcile', { method: 'POST', body: 'plain' })).status, 415);
  for (const signature of ['_', 'a'.repeat(8193)]) {
    assert.equal((await r.call('/reconcile', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': signature }, body: '{}' })).status, 400);
  }
  assert.equal((await r.call('/reconcile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ' '.repeat(4097) })).status, 400);
});

test('manifest is GET-only and a legacy agent cannot substitute its reconciliation response', async () => {
  const r = relay();
  assert.equal((await r.poll(auth)).status, 204);
  const noExtendedAgent = await r.call('/manifest');
  assert.equal(noExtendedAgent.status, 503);
  assert.equal((await noExtendedAgent.json()).reject, 'local_runner_unavailable');
  assert.equal((await r.poll({ ...v2, authorization: 'Bearer ' + 'b'.repeat(64) })).status, 404);
  const notPost = await r.call('/manifest', { method: 'POST' });
  assert.equal(notPost.status, 405);
  assert.equal(notPost.headers.get('allow'), 'GET');
  assert.equal((await r.call('/manifest?extra')).status, 404);
  assert.equal((await r.call('/manifest/private')).status, 404);
  assert.equal((await r.poll(v2)).status, 204);
  const waiting = r.call('/manifest', { headers: { cookie: 'private', 'x-rise-relay-protocol': '2' } });
  await setImmediate();
  assert.equal((await r.poll(auth)).status, 204);
  const job = await (await r.poll(v2)).json();
  assert.equal(job.path, '/manifest');
  assert.equal(job.method, 'GET');
  assert.deepEqual(job.headers, {});
  assert.equal(job.body, null);
  const body = '{"chainId":84532, "pilot":{"maxJobs":1}}';
  assert.equal((await r.reply({ id: job.id, status: 200, body, headers: { 'content-type': 'application/json' } })).status, 200);
  const actual = await waiting;
  assert.equal(actual.status, 200);
  assert.equal(await actual.text(), body);
});

test('valid idempotency keys and discovery link are delivered only through a compatible agent', async () => {
  const r = relay();
  const key = 'rehearsal-0x5.a:left_4';
  const post = value => ({ method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': value }, body: '{}' });
  for (const invalid of ['', 'word with space', 'comma,join', 'a'.repeat(129)]) {
    assert.equal((await r.call('/reconcile', post(invalid))).status, 400);
  }
  for (const path of ['/manifest', '/reconcile']) {
    assert.equal((await r.call(path, { headers: { 'idempotency-key': key } })).status, 400);
  }
  assert.equal((await r.poll(auth)).status, 204);
  assert.equal((await r.call('/reconcile', post(key))).status, 503);
  assert.equal((await r.poll(v2)).status, 204);
  const waiting = r.call('/reconcile', post(key));
  await setImmediate();
  assert.equal((await r.poll(auth)).status, 204);
  const job = await (await r.poll(v2)).json();
  assert.deepEqual(job.headers, { 'idempotency-key': key, 'content-type': 'application/json' });
  const link = '<' + origin + '/manifest>; rel="describedby"';
  assert.equal((await r.reply({ id: job.id, status: 409, body: '{"reject":"already_settled"}', headers: { link, 'set-cookie': 'private' } })).status, 200);
  const forwarded = await waiting;
  assert.equal(forwarded.status, 409);
  assert.equal(forwarded.headers.get('link'), link);
  assert.equal(forwarded.headers.has('set-cookie'), false);
});

test('an expired claimed request cannot be delivered or re-queued', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-03T00:00:00Z') });
  const r = relay();
  assert.equal((await r.poll(auth)).status, 204);
  const waiting = r.call('/reconcile');
  await setImmediate();
  const job = await (await r.poll(auth)).json();
  t.mock.timers.tick(27000);
  const expired = await waiting;
  assert.equal(expired.status, 503);
  assert.equal((await expired.json()).reject, 'local_runner_timeout');
  assert.equal((await r.reply({ id: job.id, status: 200, headers: {}, body: '{}' })).status, 409);
  assert.equal((await r.poll(auth)).status, 204);
});
