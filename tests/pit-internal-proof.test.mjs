import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

test('one exact verified tx is reclassified idempotently without altering gross or inventing external revenue',async()=>{
  const db=new PGlite();
  try {
    const owner='00000000-0000-4000-8000-000000000001', stranger='00000000-0000-4000-8000-000000000002';
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema autocash_game_private;
      create schema cron; create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
      create table public.app_operators(user_id uuid primary key); insert into public.app_operators values('${owner}');
      create function public.is_app_operator() returns boolean language sql as $$ select false $$;
      create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);
      create table autocash_game_private.pit_radio_devices(owner_id uuid);
      create table autocash_game_private.pit_radio_jobs(owner_id uuid);
      create table autocash_game_private.pit_radio_messages(owner_id uuid);
      create table autocash_game_private.pit_radio_alerts(owner_id uuid);`);
    for (const migration of ['20261202232000_rise_agent_merchant','20261202233500_rise_pit_lane',
        '20261203000500_rise_agent_merchant_public_stats','20261203002000_rise_pit_cockpit_journal','20261203004000_rise_merchant_internal_proof','20261204000200_public_receipt_status']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}.sql`,import.meta.url),'utf8'));
    }
    const value=async(query,parameters=[])=>(await db.query(query,parameters)).rows[0].v;
    const getPublic=()=>value('select public.rise_agent_merchant_public_stats() v');
    const summary=(actor=owner)=>value('select public.rise_pit_journal_summary($1) v',[actor]);
    const mark=(tx)=>value('select public.rise_agent_merchant_mark_internal_proof($1) v',[tx]);
    const proof='0x'+'a'.repeat(64), unspecified='0x'+'b'.repeat(64);
    const insert=async(p,n,tx)=>{
      await value("select public.rise_agent_merchant_receipt('claim',$1,$2,$3,'0x1') v",[p,n,'d'.repeat(64)]);
      if (tx) await value("select public.rise_agent_merchant_receipt('finish',$1,$2,t=>$3) v",[p,n,tx]);
    };
    const payer1='0x'+'1'.repeat(40),payer2='0x'+'2'.repeat(40),payer3='0x'+'3'.repeat(40);
    await insert(payer1,'0x'+'1'.repeat(64),proof);
    await insert(payer2,'0x'+'2'.repeat(64),unspecified);
    await insert(payer3,'0x'+'3'.repeat(64),null);
    const originalPublic=await getPublic();
    assert.equal(originalPublic.verifiedCalls,2);
    assert.equal(originalPublic.grossUsdcAtomic,'20000');
    await assert.rejects(mark(unspecified+'\n'),/Invalid Base transaction hash/);
    await assert.rejects(mark('0x'+'e'.repeat(64)),/No verified merchant receipt/);
    assert.equal(await value('select count(*)::int v from autocash_game_private.pit_journal'),2);
    assert.equal(await mark('0x'+'A'.repeat(64)),true);
    assert.equal(await mark(proof),false);
    assert.deepEqual(await getPublic(),originalPublic);
    const status=()=>value('select public.rise_public_receipt_status() v');
    assert.deepEqual(await status(),{confirmedCount:'2',grossAtomic:'20000',publicCount:'0',receipts:[]});
    await db.exec('insert into autocash_game_private.pit_public_receipt_releases(payer,nonce) select payer,nonce from autocash_game_private.agent_merchant_receipts order by payer');
    assert.deepEqual(await status(),{confirmedCount:'2',grossAtomic:'20000',publicCount:'1',receipts:[{id:'2',amountAtomic:'10000'}]});
    let current=await summary();
    assert.equal(current.baseConfirmedMinor,20000);
    assert.equal(current.baseInternalProofMinor,10000);
    assert.equal(current.baseUnclassifiedMinor,10000);
    assert.equal(current.merchantReceipts.find(row=>row.transaction_hash===proof).origin,'internal_proof');
    assert.equal(current.merchantReceipts.find(row=>row.transaction_hash===unspecified).origin,'unclassified');
    assert.equal(current.merchantReceipts.find(row=>row.transaction_hash===null).origin,'unclassified');
    assert.doesNotMatch(JSON.stringify(current),/external/i);
    assert.equal(await summary(stranger),null);

    const posted=(await db.query(`select provider,debit_account,credit_account,amount_minor::int as amount
      from autocash_game_private.pit_journal order by provider,source_key`)).rows;
    assert.equal(posted.length,3);
    assert.deepEqual(posted[2],{provider:'base-merchant-internal-proof',debit_account:'merchant_report_income',
      credit_account:'internal_proof_clearing',amount:10000});
    const byAccount=new Map();
    for(const row of posted){
      byAccount.set(row.debit_account,(byAccount.get(row.debit_account)??0)+row.amount);
      byAccount.set(row.credit_account,(byAccount.get(row.credit_account)??0)-row.amount);
    }
    assert.equal([...byAccount.values()].reduce((a,b)=>a+b,0),0);
    assert.equal(byAccount.get('merchant_report_income'),-10000);
    const scopes=(await db.query(`select has_function_privilege('anon','public.rise_agent_merchant_mark_internal_proof(text)','execute') as anon,
      has_function_privilege('authenticated','public.rise_agent_merchant_mark_internal_proof(text)','execute') as authenticated,
      has_function_privilege('service_role','public.rise_agent_merchant_mark_internal_proof(text)','execute') as service`)).rows[0];
    assert.deepEqual(scopes,{anon:false,authenticated:false,service:true});

    await insert(payer3,'0x'+'4'.repeat(64),proof);
    await assert.rejects(mark(proof),/more than one receipt/);
    current=await summary();
    assert.equal(current.merchantReceipts.filter(row=>row.transaction_hash===proof).filter(row=>row.origin==='internal_proof').length,1);
    assert.equal(current.baseInternalProofMinor,10000);
    assert.equal(current.baseUnclassifiedMinor,20000);
  } finally { await db.close(); }
});
