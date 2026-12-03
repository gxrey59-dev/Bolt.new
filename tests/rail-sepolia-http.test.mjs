import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createPilotHandler, jobInput, scheme } from '../wallet-policy/sepolia/http.mjs';
import { pilotEndpoint } from '../wallet-policy/sepolia/endpoint.mjs';

const hex = (digit, length) => '0x' + digit.repeat(length);
const { resource } = pilotEndpoint({ PILOT_SEPOLIA_PUBLIC_ORIGIN: 'https://sepolia-sandbox.example.org' });
const funded = hex('2', 64);
const settled = hex('3', 64);
const signature = hex('4', 130);
const id = hex('5', 64);
const executionHash = '0x' + createHash('sha256').update(JSON.stringify({ input: jobInput,
  report: { matched: 1, missing: 0, unexpected: 0, actualMinusExpectedMinor: '0' } })).digest('hex');

function fixture({ inspectError } = {}) {
  let state = {};
  let allowed = true;
  let final = false;
  let sends = 0;
  const chain = {
    addresses: { buyer: hex('a', 40), seller: hex('b', 40) },
    inspect: async () => {
      if (inspectError) throw inspectError;
      return { allowed, now: 1000n, sequence: 1n, costExpires: 3000n, reason: 'test_buyer_unfunded' };
    },
    jobId: async () => id,
    fund: async () => { sends++; allowed = false; return funded; },
    included: async () => ({status: 'success'}),
    settle: async () => { sends++; return {hash: settled, report: signature}; },
    receipt: async () => final ? {status: 'success'} : null,
  };
  const journal = { get: () => state, write: async next => { state = next; } };
  const measure = async () => ({ environment: 'SANDBOX', network: 'eip155:84532', buyer: chain.addresses.buyer, jobId: id,
    payment: { verifierSignature: signature, executionHash, treasuryFeeAtomic: '5000', sellerPayoutAtomic: '195000' }, gas: { totalGasWei: '1' } });
  return { handler: createPilotHandler({ chain, journal, measure, resource, manifest: { address: hex('d', 40), runtimeHash: hex('6', 64) } }),
    state: () => state, sends: () => sends, finalize: () => { final = true; }, freeze: () => { allowed = false; } };
}

async function authorize(handler) {
  const got = await handler(new Request(resource));
  assert.equal(got.status, 402);
  const challenge = JSON.parse(Buffer.from(got.headers.get('payment-required'), 'base64'));
  assert.equal(challenge.resource.url, resource);
  const accepted = challenge.accepts[0];
  assert.equal(accepted.network, 'eip155:84532');
  assert.equal(accepted.scheme, scheme);
  assert.equal(accepted.extra.authorization, 'ReceiveWithAuthorization');
  return { x402Version: 2, accepted, payload: { consent: signature,
    deposit: { validAfter: accepted.extra.validAfter, validBefore: accepted.extra.validBefore, v: 27, r: hex('7', 64), s: hex('8', 64) } } };
}

const submit = (h, payload, body = jobInput) => h(new Request(resource, { method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', 'Payment-Signature': Buffer.from(JSON.stringify(payload)).toString('base64') } }));

test('test-chain fixture requires HTTP challenge, bound request and final evidence before 200', async () => {
  const f = fixture();
  const payload = await authorize(f.handler);
  assert.equal((await submit(f.handler, payload, {})).status, 400);
  assert.equal(f.sends(), 0);
  const pending = await submit(f.handler, payload);
  assert.equal(pending.status, 202);
  assert.equal(pending.headers.has('payment-response'), false);
  assert.equal(f.state().receipt, undefined);
  assert.equal(f.sends(), 2);
  f.finalize();
  const done = await submit(f.handler, payload);
  assert.equal(done.status, 200);
  assert.equal(done.headers.has('payment-response'), true);
  const result = await done.json();
  assert.equal(result.environment, 'SANDBOX');
  assert.equal(result.transaction, settled);
  assert.equal(result.ledger.externalRevenueAtomic, '0');
  assert.equal(result.ledger.postings.reduce((sum, row) => sum + BigInt(row.amountAtomic), 0n), 0n);
  assert.equal((await submit(f.handler, payload)).status, 200);
  assert.equal(f.sends(), 2);
});

test('unfunded Sepolia pilot cannot issue a 402 or solicit authorization', async () => {
  const f = fixture();
  f.freeze();
  const closed = await f.handler(new Request(resource));
  assert.equal(closed.status, 403);
  assert.equal(closed.headers.has('payment-required'), false);
  assert.equal(f.sends(), 0);
});


test('Sepolia endpoint defaults to the local listener and validates a configured public HTTPS origin', () => {
  assert.deepEqual(pilotEndpoint({}), {
    port: 8789, origin: 'http://127.0.0.1:8789', resource: 'http://127.0.0.1:8789/reconcile',
  });
  assert.deepEqual(pilotEndpoint({ PILOT_SEPOLIA_PORT: '18443', PILOT_SEPOLIA_PUBLIC_ORIGIN: 'https://Sandbox.example.org:8443/' }), {
    port: 18443, origin: 'https://sandbox.example.org:8443', resource: 'https://sandbox.example.org:8443/reconcile',
  });
  for (const publicOrigin of ['', 'http://sandbox.example.org', 'https://sandbox.example.org/admin',
    'https://sandbox.example.org/.', 'https://user:pass@sandbox.example.org', 'https://sandbox.example.org?key=1',
    'https://sandbox.example.org#', 'https://sandbox.example.org:0', 'https://127.0.0.1', 'https://a.localhost',
    'https://[::1]', 'https://sandbox.example.org/ /']) {
    assert.throws(() => pilotEndpoint({ PILOT_SEPOLIA_PUBLIC_ORIGIN: publicOrigin }), /public HTTPS hostname/);
  }
  for (const port of ['0', '65536', '3.14', '']) {
    assert.throws(() => pilotEndpoint({ PILOT_SEPOLIA_PORT: port }), /PILOT_SEPOLIA_PORT/);
  }
});

test('public endpoint suppresses upstream error credentials in responses and logs', async t => {
  const logs = t.mock.method(console, 'error', () => {});
  const f = fixture({ inspectError: new Error('RPC private token: do-not-log') });
  const failed = await f.handler(new Request(resource));
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.has('payment-required'), false);
  assert.doesNotMatch(await failed.text(), /do-not-log/);
  assert.equal(logs.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(logs.mock.calls[0].arguments), /do-not-log/);
});
