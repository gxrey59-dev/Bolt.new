import {PGlite} from '@electric-sql/pglite';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('a router credit requires a signed-webhook reservation, refunds are sticky, and pause/balance fail closed',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema autocash_game_private;
    create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);
    create table autocash_game_private.agent_merchant_receipts(created_at timestamptz,settled_at timestamptz,transaction_hash text,amount_minor integer);`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261202233500_rise_pit_lane.sql',import.meta.url),'utf8'));
  const user='00000000-0000-0000-0000-000000000001',key='00000000-0000-4000-8000-000000000001';
  const run=async(a,x={})=>(await db.query('select public.rise_pit_service($1,$2) v',[a,JSON.stringify({user,...x})])).rows[0].v;
  assert.equal((await run('snapshot')).creditsAvailable,3);
  await run('stop');
  await assert.rejects(run('log_run',{result:{energy:0}}),/Router paused/);
  await run('resume');
  for(let i=0;i<3;i++) await run('log_run',{result:{energy:i}});
  await assert.rejects(run('log_run',{result:{energy:99}}),/Router credits exhausted/);
  const order={key,amount:500,price:'price_123',units:100,session:'cs_live_pit',pi:'pi_pit'};
  await assert.rejects(run('fulfill_pack',order),/did not match/);
  await run('reserve_pack',order);
  assert.equal((await run('snapshot')).paidPackUnits,0);
  await assert.rejects(run('fulfill_pack',{...order,amount:1}),/did not match/);
  await run('fulfill_pack',order);await run('fulfill_pack',order);
  assert.equal((await run('snapshot')).creditsAvailable,100);
  await run('reverse_pack',order);await run('fulfill_pack',order);
  assert.equal((await run('snapshot')).paidPackUnits,0);
  assert.equal((await run('snapshot')).revokedPacks,1);
 }finally{await db.close();}
});
