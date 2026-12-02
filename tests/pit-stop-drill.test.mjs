// Isolated rehearsal of the Dec 2 router-only stop. No Stripe, RPC, or chain requests.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AMOUNT, TERMS, PAY_TO, createMerchant, reconcile } from '../supabase/functions/agent-merchant/merchant.ts';

const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [operator,buyer,seller,verifier] = [1,2,3,4].map(uid);
const data = { expected:[{id:'invoice-1', amountMinor:'1250'}], actual:[{id:'invoice-1', amountMinor:'1249'}] };
const tx = '0x' + 'ab'.repeat(32), payer = '0x' + 'cd'.repeat(20), nonce = '0x' + 'ef'.repeat(32);
const signature = btoa(JSON.stringify({x402Version:2, accepted:TERMS, payload:{
  signature:'0x'+'11'.repeat(65), authorization:{from:payer,to:PAY_TO,nonce,value:AMOUNT,validAfter:'920',validBefore:'1170'}
}}));

test('timed local stop drill records what router-only control actually stops', async t => {
  const db = new PGlite();
  let verifiedSettlements=0;
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema autocash_game_private;
      create schema cron;create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
      create table public.app_operators(user_id uuid primary key);insert into public.app_operators values('${operator}');
      create function public.is_app_operator() returns boolean language sql as $$select false$$;
      create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);`);
    for (const file of [
      '20261202232000_rise_agent_merchant','20261202233500_rise_pit_lane','20261203001000_rise_pit_operations',
      '20261203002000_rise_pit_cockpit_journal','20261203002500_rise_pit_route_idempotency','20261203003000_rise_pit_stripe_tax'
    ]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${file}.sql`,import.meta.url),'utf8'));
    }
    const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0].v;
    const control = (op,args={}) => one('select public.rise_pit_service($1,$2) v',[op, JSON.stringify({user:operator,...args})]);
    const route = (key,digest,result=null) => one('select public.rise_pit_route_once($1,$2,$3,$4) v',[operator,key,digest,result && JSON.stringify(result)]);
    const radio = (op,actor,args={}) => one('select public.rise_pit_operations($1,$2,$3) v',[op,actor,JSON.stringify(args)]);
    const receipt = (op,p,args=[]) => one('select public.rise_agent_merchant_receipt($1,$2,$3,$4,$5,$6) v',
      [op,p.payer,p.nonce,args[0]??null,args[1]??null,args[2]??null]);

    for(const [role,userId] of [['buyer',buyer],['seller',seller],['verifier',verifier]]) {
      assert.equal((await radio('assign',operator,{role,userId,label:role,maxQueue:4,maxQuoteMinor:10000})).role,role);
    }
    const terms = {ownerId:operator, key:uid(20), sellerId:seller, verifierId:verifier, asset:'USDC', priceMinor:10000,
      deadline:new Date(Date.now()+3_600_000).toISOString(), input:data, constraints:['exact_reconciliation','all_ids','fixed_amount']};
    const job=await radio('propose',buyer,terms);
    await radio('accept',seller,{jobId:job.id,termsHash:job.termsHash});
    assert.deepEqual(await route(uid(30),'a'.repeat(64),{energy:-4}),{energy:-4});
    assert.equal(await route(uid(31),'b'.repeat(64)),null,'in-flight calculation cleared the admission check before pause');
    const creditsBefore=(await control('snapshot')).creditsAvailable;
    const started=performance.now();
    await control('stop');
    const committed=performance.now();
    await assert.rejects(route(uid(32),'c'.repeat(64)),/Router paused/);
    const refused=performance.now();
    assert.equal((await control('snapshot')).stopped,true);
    await assert.rejects(route(uid(31),'b'.repeat(64),{energy:-9}),/Router paused/);
    assert.deepEqual(await route(uid(30),'a'.repeat(64)),{energy:-4},'already recorded results replay without spending new credit');
    assert.equal((await control('snapshot')).creditsAvailable,creditsBefore);

    const newJob = await radio('propose',buyer,{...terms,key:uid(21)});
    assert.equal(newJob.state,'proposed','router stop does not freeze radio intake');
    const claimed=(await radio('pull',seller)).job;
    assert.equal(claimed.id,job.id);
    assert.equal((await radio('deliver',seller,{jobId:job.id,leaseToken:claimed.leaseToken,result:reconcile(data).report})).state,'delivered');
    assert.equal((await radio('verify',verifier,{jobId:job.id})).state,'verified','radio work stays unpaid by design');
    const journalCount=() => one('select count(*)::int v from autocash_game_private.pit_journal');
    assert.equal(await journalCount(),0,'verifier PASS is not a payment condition or payout');

    const backend={verify:async()=>true,head:async()=>'0xe1',load:p=>receipt('load',p),
      claim:(p,digest,from)=>receipt('claim',p,[digest,from]),
      settle:async()=>{verifiedSettlements++;return tx;},confirm:async()=>true,find:async()=>null,
      finish:(p,t)=>receipt('finish',p,[null,null,t])};
    const base='https://example.test/functions/v1/agent-merchant';
    const merchant=createMerchant(backend,base,()=>1000);
    const challenge=await merchant(new Request(base+'/reconcile',{method:'POST'}));
    assert.equal(challenge.status,402,'merchant still quotes independently');
    const signed=await merchant(new Request(base+'/reconcile',{
      method:'POST',headers:{'Content-Type':'application/json','Payment-Signature':signature},body:JSON.stringify(data)
    }));
    assert.equal(signed.status,200,'configured simulated settlement is independent of router stop');
    assert.equal(verifiedSettlements,1);
    assert.equal(await journalCount(),1);

    const pack={key:uid(40),amount:500,units:100,price:'price_mock'};
    assert.equal((await control('reserve_pack',pack)).state,'pending','router stop does not stop pack reservation');
    assert.equal(await one("select public.rise_pit_taxed_pack_paid($1,$2,'cs_live_mock','pi_mock',500,41) v",[operator,pack.key]),true);
    assert.equal((await control('snapshot')).creditsAvailable,creditsBefore+100);
    assert.equal(await journalCount(),3,'tax is a separate balanced entry');
    await control('reverse_pack',{pi:'pi_mock'});
    assert.equal((await control('snapshot')).creditsAvailable,creditsBefore,'reversal fixture revokes credits, not real funds');
    assert.equal((await control('snapshot')).stopped,true);
    await control('resume');
    assert.equal(await route(uid(32),'c'.repeat(64)),null);
    t.diagnostic(`Local stopwatch: stop commit ${(committed-started).toFixed(2)} ms, stop request to first verified block ${(refused-started).toFixed(2)} ms. Laptop/CI fixture timing only.`);
  } finally { await db.close(); }
});
