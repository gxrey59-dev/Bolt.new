import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const a='00000000-0000-4000-8000-000000000001';
const key='00000000-0000-4000-8000-000000000012';
test('cockpit invalidates without sensitive payloads; journal reports real currencies once and keeps credits as liability',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema autocash_game_private;
   create schema cron; create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
   create table public.app_operators(user_id uuid primary key); insert into public.app_operators values('${a}');
   create function public.is_app_operator() returns boolean language sql as $$ select false $$;
   create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);
   create table autocash_game_private.pit_radio_devices(owner_id uuid);
   create table autocash_game_private.pit_radio_jobs(owner_id uuid);
   create table autocash_game_private.pit_radio_messages(owner_id uuid);
   create table autocash_game_private.pit_radio_alerts(owner_id uuid);
  `);
  for(const f of ['20261202232000_rise_agent_merchant','20261202233500_rise_pit_lane','20261203002000_rise_pit_cockpit_journal','20261203002500_rise_pit_route_idempotency','20261203003000_rise_pit_stripe_tax','20261205022000_second_router_credit_pack']) {
   await db.exec(await readFile(new URL(`../supabase/migrations/${f}.sql`,import.meta.url),'utf8'));
  }
  const one=async(q,p=[])=>(await db.query(q,p)).rows[0].v;
  const run=(op,x={})=>one('select public.rise_pit_service($1,$2) v',[op,JSON.stringify({user:a,...x})]);
  const route=(digest,result=null)=>one('select public.rise_pit_route_once($1,$2,$3,$4) v',[a,key,digest,result&&JSON.stringify(result)]);
  assert.equal(await route('a'.repeat(64)),null);
  assert.deepEqual(await route('a'.repeat(64),{energy:-2}),{energy:-2});
  assert.deepEqual(await route('a'.repeat(64),{energy:9}),{energy:-2});
  await assert.rejects(route('b'.repeat(64)),/belongs to another job/);
  assert.equal(await one('select count(*)::int v from autocash_game_private.pit_router_runs'),1);
  const pack={key,amount:500,price:'price_test',units:100,pi:'pi_test',session:'cs_test'};
  await run('reserve_pack',pack);
  await run('fulfill_pack',pack);
  await run('fulfill_pack',pack);
  await run('reverse_pack',pack);
  const payer='0x'+'a'.repeat(40),nonce='0x'+'b'.repeat(64),tx='0x'+'c'.repeat(64);
  await db.query("select public.rise_agent_merchant_receipt('claim',$1,$2,$3,'0x315')",[payer,nonce,'a'.repeat(64)]);
  let summary=await one('select public.rise_pit_journal_summary($1) v',[a]);
  assert.equal(summary.baseConfirmedMinor,0);assert.equal(summary.stripePackGrossCents,500);assert.equal(summary.refundedOrHeldPacks,1);
  await db.query("select public.rise_agent_merchant_receipt('finish',$1,$2,t=>$3)",[payer,nonce,tx]);
  await db.query("select public.rise_agent_merchant_receipt('finish',$1,$2,t=>$3)",[payer,nonce,tx]);
  summary=await one('select public.rise_pit_journal_summary($1) v',[a]);
  assert.equal(summary.baseConfirmedMinor,10000);
  assert.equal(await one('select count(*)::int v from autocash_game_private.pit_journal'),2);
  assert.equal(await one("select credit_account v from autocash_game_private.pit_journal where provider='stripe-pack'"),'prepaid_credit_liability');
  const taxed={...pack,key:'00000000-0000-4000-8000-000000000099'};
  await run('reserve_pack',taxed);
  const fulfillTax=(tax)=>one("select public.rise_pit_taxed_pack_paid($1,$2,'cs_live_final','pi_taxed',500,$3) v",[a,taxed.key,tax]);
  assert.equal(await fulfillTax(44),true);
  assert.equal(await fulfillTax(44),true);
  await assert.rejects(fulfillTax(45),/differs from the original/);
  assert.equal(await one("select amount_minor::int v from autocash_game_private.pit_journal where provider='stripe-pack-tax'"),44);
  const large={...pack,key:'00000000-0000-4000-8000-000000000098',price:'price_large',amount:2000,units:500};
  await run('reserve_pack',large);
  const confirmLarge=(amount)=>one("select public.rise_pit_taxed_pack_paid($1,$2,'cs_live_large','pi_large',$3,50) v",[a,large.key,amount]);
  await assert.rejects(confirmLarge(500),/does not match/);
  await confirmLarge(2000);await confirmLarge(2000);
  assert.equal((await run('snapshot')).paidPackUnits,600);
  assert.ok(await one('select count(*)::int v from public.pit_change_pulse')>=4);
  assert.equal(await one("select has_table_privilege('anon','public.pit_change_pulse','select') v"),false);
 }finally{await db.close();}
});
