import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { AMOUNT, NETWORK, TERMS, createMerchant, type Backend } from '../supabase/functions/agent-merchant/merchant.ts';

const manifestPath = new URL('../public/.well-known/agent.json', import.meta.url);
const base = 'https://example.test/functions/v1/agent-merchant';
const get = (path: string, init?: RequestInit) => new Request(base + path, init);
const fail = async () => { throw Error('Paid rails must not run on discovery.'); };
const backend = { verify: fail, settle: fail, head: fail, confirm: fail, find: fail, load: fail, claim: fail, finish: fail };

test('live discovery matches the static card and the recovery-only handler', async () => {
  const card = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(card.schemaVersion, 'rise-agent-discovery/v1');
  assert.equal(card.protocol.a2aCompatible, false);
  assert.equal(card.capabilities[0].price.amountAtomic, AMOUNT);
  assert.equal(card.capabilities[0].price.network, NETWORK);
  assert.equal(card.capabilities[0].price.scheme, TERMS.scheme);
  assert.match(card.capabilities[0].price.settlement, /not escrow/);
  assert.match(card.links.reputation, /\/reputation$/);
  const contract = card.capabilities[0].contract;
  assert.equal(contract.rail.amountAtomic, TERMS.amount);
  assert.equal(contract.rail.assetContract, TERMS.asset);
  assert.equal(contract.rail.payTo, TERMS.payTo);
  assert.equal(contract.rail.advertisedAuthorizationTimeoutSeconds, TERMS.maxTimeoutSeconds);
  assert.equal(contract.settlement.escrow.supported, false);
  assert.equal(contract.settlement.refund.automatic, false);
  assert.equal(contract.verification.pass.reportDiscrepanciesAreValid, true);
  assert.equal(contract.limits.merchantEnforcedRollingSpendCapAtomicPerCaller, null);
  assert.deepEqual(contract.idempotency.key, ['payer_address', 'eip3009_nonce']);
  assert.equal(contract.outcomes['202'].action, 'retry_same_body_and_signature');
  assert.equal(contract.outcomes.networkTimeout.replacementAuthorizationSafe, false);
  const handler = createMerchant({confirm: fail, find: fail, load: fail, finish: fail}, base);
  const manifest = await (await handler(get('/manifest'))).json();
  assert.equal(manifest.links.discovery, base + '/discovery');
  const served = await handler(new Request(manifest.links.discovery));
  assert.equal(served.status, 200);
  assert.deepEqual(await served.json(), card);
  assert.equal((await handler(get('/discovery', {method:'POST'}))).status, 405);
  assert.equal(card.capabilities[0].availability, manifest.legacy.status);
  assert.equal(contract.outcomes['402'], undefined);
  assert.equal(card.capabilities[0].statusCheck.url, card.capabilities[0].url);
  assert.equal(new URL(card.capabilities[0].statusCheck.url).pathname, new URL(manifest.legacy.url).pathname);
  const status = await handler(get('/reconcile'));
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.status, card.capabilities[0].statusCheck.mode);
  assert.equal(statusBody.challengeState, card.capabilities[0].statusCheck.challengeState);
  assert.equal(statusBody.nextAction, card.capabilities[0].statusCheck.nextAction);
  const response = await handler(get('/reconcile', {method:'POST'}));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Payment-Required'), null);
  const rejection = await response.json();
  assert.deepEqual(contract.outcomes['403'].match, { reject: rejection.reject, challengeState: rejection.challengeState });
  assert.equal(contract.outcomes['403'].action, rejection.nextAction);
  assert.deepEqual(contract.outcomes['503'].variants[0], {
    match: { challengeState: 'challenge_unavailable' },
    paymentState: 'unknown',
    action: 'page_operator',
    replacementAuthorizationSafe: false,
  });
  assert.equal(rejection.challenge, statusBody.challenge);
  assert.equal(contract.outcomes['403'].statusMethod, rejection.challengeMethod);
});

test('public reputation validates and selects fields, publishes null zero-state ratios, and never charges', async () => {
  const stats: Backend['publicStats'] = async () => ({
    verifiedCalls: 0, uniqueBuyerWallets: 0, repeatBuyerWallets: 0, grossUsdcAtomic: '0',
    payer: 'must-never-leak', transactionHash: 'must-never-leak', requestDigest: 'must-never-leak',
  });
  const merchant = createMerchant({ ...backend, publicStats: stats }, base);
  const response = await merchant(get('/reputation'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const reputation = await response.json();
  assert.equal(reputation.callsPerUniqueBuyerWallet, null);
  assert.equal(reputation.verifiedCalls, 0);
  assert.equal(reputation.grossUsdcAtomic, '0');
  assert.doesNotMatch(JSON.stringify(reputation), /must-never-leak/);
  assert.equal((await merchant(get('/reputation', { method: 'POST' }))).status, 405);
  assert.equal((await createMerchant(backend, base)(get('/reputation'))).status, 503);
});

test('private aggregate counts only verified receipts and never exposes buyer rows', async () => {
  const db = new PGlite();
  const initial = new URL('../supabase/migrations/20261202232000_rise_agent_merchant.sql', import.meta.url);
  const stats = new URL('../supabase/migrations/20261203000500_rise_agent_merchant_public_stats.sql', import.meta.url);
  try {
    await db.exec('create schema autocash_game_private; create role anon; create role authenticated; create role service_role;');
    await db.exec(await readFile(initial, 'utf8'));
    await db.exec(await readFile(stats, 'utf8'));
    const load = async () => {
      const { rows } = await db.query('select public.rise_agent_merchant_public_stats() as stats');
      return rows[0].stats;
    };
    assert.deepEqual(await load(), { verifiedCalls: 0, uniqueBuyerWallets: 0, repeatBuyerWallets: 0, grossUsdcAtomic: '0' });
    await db.exec(`
      insert into autocash_game_private.agent_merchant_receipts (payer,nonce,request_digest,start_block,transaction_hash,settled_at)
      values ('0x'||repeat('1',40),'0x'||repeat('a',64),repeat('a',64),'0xc','0x'||repeat('3',64),now()),
        ('0x'||repeat('1',40),'0x'||repeat('b',64),repeat('b',64),'0xc','0x'||repeat('4',64),now()),
        ('0x'||repeat('2',40),'0x'||repeat('c',64),repeat('c',64),'0xc','0x'||repeat('5',64),now()),
        ('0x'||repeat('3',40),'0x'||repeat('d',64),repeat('d',64),'0xc',null,null);
    `);
    assert.deepEqual(await load(), { verifiedCalls: 3, uniqueBuyerWallets: 2, repeatBuyerWallets: 1, grossUsdcAtomic: '30000' });
    const response = await createMerchant({ ...backend, publicStats: load }, base)(get('/reputation'));
    assert.equal((await response.json()).callsPerUniqueBuyerWallet, 1.5);
    const { rows } = await db.query(`
      select has_function_privilege('anon','public.rise_agent_merchant_public_stats()','EXECUTE') as anon_allowed,
        has_function_privilege('authenticated','public.rise_agent_merchant_public_stats()','EXECUTE') as auth_allowed,
        has_function_privilege('service_role','public.rise_agent_merchant_public_stats()','EXECUTE') as service_allowed;
    `);
    assert.deepEqual(rows, [{ anon_allowed: false, auth_allowed: false, service_allowed: true }]);
  } finally {
    await db.close();
  }
});
