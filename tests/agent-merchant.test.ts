import assert from 'node:assert/strict';
import test from 'node:test';
import { AMOUNT, TERMS, PAY_TO, createMerchant, reconcile, type Backend } from '../supabase/functions/agent-merchant/merchant.ts';

const root = 'https://example.test/functions/v1/agent-merchant';
const payer = '0x' + '23'.repeat(20), nonce = '0x' + '12'.repeat(32), tx = '0x' + '34'.repeat(32);
const body = { expected: [{ id: '1', amountMinor: '999999999999999' }], actual: [{ id: '1', amountMinor: '100' }] };
const signed = (to = PAY_TO) => btoa(JSON.stringify({ x402Version: 2, accepted: TERMS,
  payload: { signature: '0x' + '11'.repeat(65), authorization: { from: payer, to, nonce, value: AMOUNT, validAfter: '940', validBefore: '1120' } } }));
function req(sig?: string, input: unknown = body) {
  return new Request(root+'/reconcile', { method: 'POST', headers: { 'Content-Type': 'application/json',
    ...(sig ? { 'Payment-Signature': sig } : {}) }, body: JSON.stringify(input) });
}
function fixtures() {
  let receipt: Awaited<ReturnType<Backend['load']>> = null;
  let settles = 0, found: string | null = null, fail = false, chainValid = true;
  const handler = createMerchant({
    verify: async () => true, head: async () => '0xe1',
    load: async () => receipt,
    claim: async (p, digest, startBlock) => {
      if (receipt) return false;
      receipt = { payer: p.payer, nonce: p.nonce, digest, startBlock, transaction: null };
      return true;
    },
    settle: async () => {
      settles++;
      if (fail) throw Error('lost response');
      return tx;
    },
    confirm: async () => chainValid, find: async () => found,
    finish: async (_p, transaction) => { if (receipt) receipt.transaction = transaction; },
  }, root, () => 1000);
  return { handler, loadReceipt: async () => receipt, settles: () => settles, fail: () => { fail = true; }, recover: () => { found = tx; },
    noProof: () => { chainValid = false; } };
}
test('public manifest and standard 402 are free, malformed authorizations and invalid work cannot settle', async () => {
  const f = fixtures();
  assert.equal((await (await f.handler(new Request(root + '/manifest'))).json()).price.display, '0.01 USDC');
  const challenge = await f.handler(req());
  assert.equal(challenge.status, 402);
  assert.deepEqual(JSON.parse(atob(challenge.headers.get('Payment-Required')!)).accepts, [TERMS]);
  assert.equal((await f.handler(req(signed(payer)))).status, 402);
  assert.equal((await f.handler(req(signed(), { expected: [], actual: [] }))).status, 400);
  assert.equal(f.settles(), 0);
});
test('concurrent replays submit once and an authorization cannot unlock another report', async () => {
  const f = fixtures();
  const out = await Promise.all([f.handler(req(signed())), f.handler(req(signed()))]);
  assert.ok(out.some(r => r.status === 200));
  assert.equal(f.settles(), 1);
  const replay = await f.handler(req(signed()));
  assert.equal(replay.status, 200);
  assert.equal(JSON.parse(atob(replay.headers.get('Payment-Response')!)).transaction, tx);
  assert.equal((await replay.json()).actualMinusExpectedMinor, '-999999999999899');
  assert.equal((await f.handler(req(signed(), { ...body, actual: [] }))).status, 409);
  assert.equal(f.settles(), 1);
});
test('a lost settle response is recovered from the chain without a second charge', async () => {
  const f = fixtures();
  f.fail();
  assert.equal((await f.handler(req(signed()))).status, 202);
  f.recover();
  f.noProof();
  assert.equal((await f.handler(req(signed()))).status, 202);
  assert.equal(f.settles(), 1);
  const g = fixtures();
  g.fail();
  assert.equal((await g.handler(req(signed()))).status, 202);
  g.recover();
  assert.equal((await g.handler(req(signed()))).status, 200);
  assert.equal(g.settles(), 1);
});
test('arithmetic distinguishes missing and unexpected rows without fractional rounding', () => {
  const r = reconcile({ expected: [{ id: 'a', amountMinor: '1' }], actual: [{ id: 'b', amountMinor: '-2' }] }).report;
  assert.deepEqual(r.entries.map(x => x.status), ['missing', 'unexpected']);
  assert.equal(r.actualMinusExpectedMinor, '-3');
  assert.throws(() => reconcile({ expected: [{ id: 'a', amountMinor: '1.00' }], actual: [] }));
});

test('production recovery backend publishes the planned one-job price without opening payment admission', async () => {
  const recovery = { load: async () => null, find: async () => null, confirm: async () => false, finish: async () => {} };
  const handler = createMerchant(recovery, root, () => 1000);
  const terms = (await (await handler(new Request(root + '/manifest'))).json()).verifiedJobs;
  assert.equal(terms.feeBps, 250);
  assert.equal(terms.minimumStakeAtomic, '440000');
  assert.equal(terms.feeFloorAtomic, '20000');
  assert.equal(terms.feeFormula, 'max(floor(stakeAtomic * feeBps / 10000), feeFloorAtomic)');
  assert.equal(terms.admission, 'closed');
  assert.equal(terms.escrowWallet, null);
  assert.equal(terms.paymentInstructions, null);
  assert.equal(terms.starterProfile.tableLimitAtomic, terms.minimumStakeAtomic);
  assert.equal(terms.starterProfile.rolling24hPerBuyerAtomic, terms.minimumStakeAtomic);
  assert.equal(BigInt(terms.starterProfile.minimumReserveAtomic), BigInt(terms.minimumStakeAtomic) * BigInt(terms.reserveMultiple));
  assert.equal(terms.starterProfile.status, 'planned');
  assert.equal(terms.costUpperBoundAtomic, null);
  assert.equal(terms.buyerMaxShareBps, null);
  assert.deepEqual(terms.concentrationLadder, {
    currentTier: null,
    verifiedSettledJobs: null,
    countBasis: 'lifetime_successful_settlements',
    countScope: 'escrow_contract',
    maxTrackedBuyerWallets: 256,
    tierSelection: 'next_settlement_ordinal',
    plannedFirstTier: { minSettledJobs: 1, maxSettledJobs: 10, buyerMaxShareBps: 10_000 },
    tiers: [
      { minSettledJobs: 1, maxSettledJobs: 10, buyerMaxShareBps: 10_000 },
      { minSettledJobs: 11, maxSettledJobs: 50, buyerMaxShareBps: 8_000 },
      { minSettledJobs: 51, maxSettledJobs: 200, buyerMaxShareBps: 5_000 },
      { minSettledJobs: 201, maxSettledJobs: null, buyerMaxShareBps: 2_000 },
    ],
  });
  assert.deepEqual(terms.pilot, {
    admission: 'closed', maxBuyers: 1, maxJobs: 1, batchEntryPoint: null, scheme: 'rise-escrow-eip3009-v1',
    authorization: 'ReceiveWithAuthorization', standardExactCompatible: false,
    challengeState: 'admission_closed', nextAction: 'wait_for_admission',
  });
  const status = await handler(new Request(root + '/reconcile'));
  assert.equal(status.status, 200);
  assert.equal(status.headers.get('Cache-Control'), 'no-store');
  assert.equal(status.headers.get('Payment-Response'), null);
  assert.equal(status.headers.get('Payment-Required'), null);
  const statusBody = await status.json();
  assert.deepEqual(statusBody, {
    status: 'receipt_recovery_only', admission: 'closed', reason: 'wallet_controls_unavailable',
    terms: root + '/manifest', challenge: root + '/reconcile', challengeMethod: 'GET',
    challengeState: 'admission_closed', scheme: 'rise-escrow-eip3009-v1', nextAction: 'wait_for_admission',
    paymentInstructions: null,
    instruction: 'Retry only an existing paid request with the original body and authorization.',
  });
  for (const request of [req(), req(signed())]) {
    const response = await handler(request);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Payment-Required'), null);
    assert.equal(response.headers.get('Payment-Response'), null);
    assert.deepEqual(await response.json(), { reject: 'wallet_controls_unavailable', ...statusBody });
  }
  const unavailable = createMerchant({ ...recovery, load: async () => { throw Error('Recovery storage down'); } }, root, () => 1000);
  const fault = await unavailable(req(signed()));
  assert.equal(fault.status, 503);
  assert.equal(fault.headers.get('Payment-Required'), null);
  assert.equal(fault.headers.get('Payment-Response'), null);
  assert.equal(fault.headers.get('Retry-After'), null);
  assert.deepEqual(await fault.json(), {
    error: 'Payment service unavailable. Retry with the same authorization.',
    challengeState: 'challenge_unavailable',
    nextAction: 'page_operator',
    replacementAuthorizationSafe: false,
  });
});

test('recovery-only handler delivers an existing receipt after authorization expiry', async () => {
  const f = fixtures();
  assert.equal((await f.handler(req(signed()))).status, 200);
  const unexpected = async () => { throw Error('Stored receipt replay should only read.'); };
  const handler = createMerchant({load:f.loadReceipt, find:unexpected, confirm:unexpected, finish:unexpected}, root, () => 2000);
  const replay = await handler(req(signed()));
  assert.equal(replay.status, 200);
  assert.equal(JSON.parse(atob(replay.headers.get('Payment-Response')!)).transaction, tx);
  assert.equal((await handler(req(signed(), {expected:[], actual:body.actual}))).status, 409);
  assert.equal(f.settles(), 1);
});
