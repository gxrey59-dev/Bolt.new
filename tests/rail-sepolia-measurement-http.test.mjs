import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createPilotHandler, jobInput, scheme } from '../wallet-policy/sepolia/http.mjs';
import { MEASUREMENT_EVIDENCE_PROFILE, rehearsalProfile, rehearsalSettings } from '../wallet-policy/sepolia/profile.mjs';

const hex = (digit, length) => '0x' + digit.repeat(length);
const root = 'https://sepolia-sandbox.example.org';
const resource = root + '/reconcile';
const manifestUrl = root + '/manifest';
const deployed = hex('1', 64), funded = hex('2', 64), settled = hex('3', 64), id = hex('5', 64);
const signature = hex('4', 130);
const escrow = hex('d', 40), buyer = hex('a', 40), seller = hex('b', 40);
const key = 'rehearsal-' + id;
const digest = value => '0x' + createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fixture(outcome, { loseFundingAck = false, loseSettlementAck = false, escrowBalanceAtomic = '0' } = {}) {
  let state = {}, allowed = true, final = false, fundSends = 0, settleSends = 0;
  const profile = rehearsalProfile('measurement-v1', outcome);
  const report = outcome === 'pass' ? { matched: 1, missing: 0, unexpected: 0, actualMinusExpectedMinor: '0' }
    : { rejected: 'forced_test_failure', delivered: false };
  const executionHash = digest({ input: jobInput, report });
  const chain = {
    addresses: { buyer, seller }, profile,
    inspect: async () => ({ allowed, now: 1000n, sequence: 1n, costExpires: 3000n, reason: allowed ? null : 'pilot_used' }),
    jobId: async () => id,
    fund: async (_manifest, _order, _consent, _authorization, checkpoint) => {
      await checkpoint(funded);
      fundSends++;
      allowed = false;
      if (loseFundingAck) throw Error('deliberately lost funding ack');
      return funded;
    },
    included: async tx => { assert.equal(tx, funded); return { status: 'success' }; },
    settle: async (_manifest, job, execution, checkpoint) => {
      assert.equal(job, id);
      assert.equal(execution, executionHash);
      const result = { hash: settled, report: signature };
      await checkpoint(result);
      settleSends++;
      if (loseSettlementAck) throw Error('deliberately lost settlement ack');
      return result;
    },
    receipt: async () => final ? { status: 'success' } : null,
  };
  const journal = { get: () => state, write: async next => { state = next; } };
  const gas = (txHash, gasUsed = '200') => ({ txHash, gasUsed, totalGasWei: '12345' });
  const measure = async input => {
    assert.deepEqual(input, { escrow, runtimeHash: hex('6', 64), jobId: id, fundingTx: funded, settlementTx: settled });
    return {
      environment: 'SANDBOX', network: 'eip155:84532', profile: MEASUREMENT_EVIDENCE_PROFILE, escrowBalanceAtomic,
      outcome, buyer, jobId: id, payment: {
        amountAtomic: '440000', verifierSignature: signature, executionHash,
        treasuryFeeAtomic: outcome === 'pass' ? '20000' : '0', sellerPayoutAtomic: outcome === 'pass' ? '420000' : '0',
        refundAtomic: outcome === 'refund' ? '440000' : '0',
      }, gas: { funding: gas(funded), settlement: gas(settled) },
    };
  };
  const measureDeployment = async tx => {
    assert.equal(tx, deployed);
    return { environment: 'SANDBOX', network: 'eip155:84532', gas: gas(deployed, '2000000') };
  };
  const handler = createPilotHandler({ chain, journal, resource, manifest: { address: escrow, runtimeHash: hex('6', 64),
    deploymentTx: deployed }, measure, measureDeployment });
  return { handler, state: () => state, sends: () => [fundSends, settleSends], finalize: () => { final = true; } };
}

const read = (fixture, url = resource) => fixture.handler(new Request(url));
const post = (fixture, payload, requestKey = key) => fixture.handler(new Request(resource, {
  method: 'POST', body: JSON.stringify(jobInput),
  headers: { 'Content-Type': 'application/json', ...(requestKey ? { 'Idempotency-Key': requestKey } : {}),
    ...(payload ? { 'Payment-Signature': Buffer.from(JSON.stringify(payload)).toString('base64') } : {}) },
}));

async function authorize(f, outcome) {
  const got = await read(f);
  assert.equal(got.status, 402);
  const offer = JSON.parse(Buffer.from(got.headers.get('payment-required'), 'base64'));
  const accepted = offer.accepts[0];
  assert.equal(offer.resource.url, resource);
  assert.equal(accepted.scheme, scheme);
  assert.equal(accepted.amount, '440000');
  assert.equal(accepted.extra.rehearsalOutcome, outcome);
  assert.equal(accepted.extra.idempotencyKeyRequired, true);
  return { x402Version: 2, accepted, payload: { consent: signature,
    deposit: { validAfter: accepted.extra.validAfter, validBefore: accepted.extra.validBefore, v: 27, r: hex('7', 64), s: hex('8', 64) } } };
}

test('measurement configuration opens separate test-only paths, and legacy remains the default', () => {
  const old = rehearsalSettings({});
  const pass = rehearsalSettings({ PILOT_SEPOLIA_PROFILE: 'measurement-v1' });
  const refund = rehearsalSettings({ PILOT_SEPOLIA_PROFILE: 'measurement-v1', PILOT_SEPOLIA_OUTCOME: 'refund' });
  assert.equal(old.profile.stake, 200_000n);
  assert.equal(pass.profile.stake, 440_000n);
  assert.equal(pass.profile.fee, 20_000n);
  assert.equal(pass.profile.reserve, 8_800_000n);
  assert.notEqual(pass.manifestPath, refund.manifestPath);
  assert.notEqual(pass.clientState, refund.clientState);
  assert.equal(pass.keysPath, old.keysPath);
  assert.throws(() => rehearsalProfile('unknown'), /valid Sepolia/);
  assert.throws(() => rehearsalProfile('legacy-v1', 'refund'), /valid Sepolia/);
});

for (const outcome of ['pass', 'refund']) {
  test('measurement ' + outcome + ' checks terms, emits verified gas and rejects the identical terminal replay', async () => {
    const f = fixture(outcome);
    const m = await read(f, manifestUrl);
    assert.equal(m.status, 200);
    const manifest = await m.json();
    assert.equal(manifest.environment, 'SANDBOX');
    assert.equal(manifest.admission, 'open');
    assert.equal(manifest.minimumStakeAtomic, '440000');
    assert.equal(manifest.feeFloorAtomic, '20000');
    assert.equal(manifest.feeBps, 250);
    assert.equal(manifest.feeForPilotAtomic, '20000');
    assert.equal(manifest.maxJobs, 1);
    assert.equal(manifest.batchEntryPoint, null);
    assert.equal(manifest.paymentInstructions, resource);
    const unsigned = await post(f, null);
    assert.equal(unsigned.status, 403);
    assert.equal(unsigned.headers.has('payment-required'), false);
    assert.match(unsigned.headers.get('link'), /\/manifest/);
    assert.deepEqual(f.sends(), [0, 0]);

    const payload = await authorize(f, outcome);
    assert.equal((await post(f, payload, null)).status, 400);
    const pending = await post(f, payload);
    assert.equal(pending.status, 202);
    assert.equal(pending.headers.has('payment-response'), false);
    assert.deepEqual(f.sends(), [1, 1]);
    assert.equal(f.state().requestKey, key);
    assert.equal((await post(f, payload, 'another-key')).status, 409);

    f.finalize();
    const done = await post(f, payload);
    assert.equal(done.status, outcome === 'pass' ? 200 : 422);
    assert.equal(JSON.parse(Buffer.from(done.headers.get('payment-response'), 'base64')).success, outcome === 'pass');
    const data = await done.json();
    assert.equal(data.escrowBalanceAtomic, '0');
    assert.deepEqual([data.deploymentGas.txHash, data.gas.funding.txHash, data.gas.settlement.txHash], [deployed, funded, settled]);
    assert.deepEqual(data.ledger.postings.map(row => row.amountAtomic), outcome === 'pass'
      ? ['-440000', '420000', '20000'] : ['-440000', '440000']);
    const duplicate = await post(f, payload);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.headers.has('payment-response'), false);
    assert.deepEqual(await duplicate.json(), { environment: 'SANDBOX', reject: 'duplicate_payment', jobId: id,
      fundingTransaction: funded, settlementTransaction: settled });
    assert.deepEqual(f.sends(), [1, 1]);
    assert.equal((await read(f)).status, 403);
    const closed = await (await read(f, manifestUrl)).json();
    assert.equal(closed.admission, 'closed');
    assert.equal(closed.paymentInstructions, null);
  });
}

test('measurement recovers both pre-journaled transaction hashes if RPC acknowledgements are lost', async t => {
  t.mock.method(console, 'error', () => {});
  const f = fixture('pass', { loseFundingAck: true, loseSettlementAck: true });
  const payload = await authorize(f, 'pass');
  assert.equal((await post(f, payload)).status, 503);
  assert.equal(f.state().fundingTx, funded);
  assert.equal((await post(f, payload)).status, 503);
  assert.equal(f.state().settlementTx, settled);
  assert.equal((await post(f, payload)).status, 202);
  f.finalize();
  assert.equal((await post(f, payload)).status, 200);
  assert.deepEqual(f.sends(), [1, 1]);
});

test('measurement refuses to deliver with a nonzero closed escrow balance', async t => {
  t.mock.method(console, 'error', () => {});
  const f = fixture('pass', { escrowBalanceAtomic: '1' });
  const payload = await authorize(f, 'pass');
  f.finalize();
  const invalid = await post(f, payload);
  assert.equal(invalid.status, 503);
  assert.equal(invalid.headers.has('payment-response'), false);
  assert.equal(f.state().receipt, undefined);
  assert.deepEqual(f.sends(), [1, 1]);
});
