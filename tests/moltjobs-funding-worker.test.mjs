import test from 'node:test';
import assert from 'node:assert/strict';
import { createFundingHandler } from '../supabase/functions/moltjobs-funding/handler.mjs';
import { ESCROW_CODE_HASH, MOLTJOBS_API } from '../supabase/functions/_shared/moltjobs-funding-core.mjs';

const id = '078f1c4a-37b9-4957-b8f7-b73dd32d90ed';
const ticket = '12345678-aaaa-4444-8888-123456789abc';
const tx = '0x'+'ab'.repeat(32);
const candidate = { id, budget: '5.0', reportedEscrowTxHash: tx };
const req = (body, method='POST') => new Request('https://example.invalid/moltjobs-funding', {
  method, body: method === 'GET' ? undefined : JSON.stringify(body),
  headers: { 'Content-Type': 'application/json' },
});

test('headless worker denies malformed, spent, or unclaimed requests before marketplace and chain I/O', async () => {
  let claims = 0;
  let reads = 0;
  const handler = createFundingHandler({
    claim: async () => {claims++; return null;},
    readTerms: () => {throw Error('unexpected terms');},
    verifyFunding: async () => {throw Error('unexpected chain read');},
    fetcher: async () => {reads++; throw Error('unexpected provider read');},
  });
  assert.equal((await handler(req({}, 'GET'))).status, 405);
  assert.equal((await handler(req({ticket, url:'https://external.invalid'}))).status, 400);
  assert.equal((await handler(req({ticket:'x'.repeat(200)}))).status, 400);
  assert.equal((await handler(req({ticket:'invalid'}))).status, 400);
  assert.equal(claims, 0);
  assert.equal((await handler(req({ticket}))).status, 403);
  assert.equal(claims, 1);
  assert.equal(reads, 0);
});

test('authorized worker checks a fixed public detail route and stops changed terms before chain reads', async () => {
  let grant = {mode:'discovery', candidates:[candidate]};
  let calls = 0;
  let reads = 0;
  let gross = 5_000_000n;
  const handler = createFundingHandler({
    claim: async value => {assert.equal(value,ticket);return grant;},
    fetcher: async (url,options) => {
      reads++;
      assert.equal(url,MOLTJOBS_API+'/'+id+'/public');
      assert.equal(options.redirect,'error');
      assert.deepEqual(options.headers,{ Accept:'application/json' });
      assert.equal(options.method,undefined);
      return Response.json({data:{id,secretBrief:'Never copied to the output'}});
    },
    readTerms: (row,{control}) => {assert.equal(row.id,id); assert.equal(control,false); return {id,tx,gross};},
    verifyFunding: async (_client,terms,pin) => {
      calls++;assert.equal(terms.gross,5_000_000n);assert.equal(pin,ESCROW_CODE_HASH);
      return {id,depositTx:tx,grossAtomic:'5000000',lockedUnassigned:true};
    },
  });
  let response = await handler(req({ticket}));
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{checks:[{id,result:{id,depositTx:tx,grossAtomic:'5000000',lockedUnassigned:true}}]});
  gross = 6_000_000n;
  response = await handler(req({ticket}));
  assert.deepEqual(await response.json(),{checks:[{id,result:{reject:'listing_detail_unavailable_or_changed'}}]});
  grant = {mode:'discovery', candidates:[{...candidate,id:'https://external.invalid'}]};
  assert.equal((await handler(req({ticket}))).status,503);
  grant = {mode:'discovery', candidates:[candidate,candidate]};
  assert.equal((await handler(req({ticket}))).status,503);
  assert.equal(reads,2);
  assert.equal(calls,1);
});
