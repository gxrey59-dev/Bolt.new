import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const walletA = '0x'+'1a'.repeat(20), walletB = '0x'+'2b'.repeat(20);

test('Wallet intents are scoped, digest-bound, fail closed and never release uncertain reserves', async () => {
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema autocash_game_private;
      create table public.app_operators(user_id uuid primary key);
      insert into public.app_operators values ('${id(1)}'), ('${id(2)}');`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261203214500_rise_wallet_intents.sql',import.meta.url),'utf8'));
    const operator=id(1), guest=id(2), accountId=id(11), accountId2=id(12);
    const run=async(a,x={},actor=operator,projectKey='rise')=>(await db.query(
      'select public.rise_wallet_intents($1,$2,$3) v',[a,actor,JSON.stringify({projectKey,...x})])).rows[0].v;
    assert.equal((await run('snapshot',{},id(22))).status,403);
    assert.deepEqual(Object.values((await run('snapshot')).executors),[false,false,false,false]);
    assert.deepEqual((await db.query("select has_function_privilege('authenticated','public.rise_wallet_intents(text,uuid,jsonb)','EXECUTE') v")).rows,[{v:false}]);
    assert.equal((await run('register_account',{accountId,kind:'base_wallet',locator:walletA})).ownershipVerified,false);
    assert.equal((await run('configure',{accountId,action:'transfer_base_usdc',mode:'approval',allowedTargets:[]},guest)).status,404);
    assert.equal((await run('snapshot',{},operator,'other')).accounts.length,0);
    assert.equal((await run('configure',{accountId,action:'transfer_base_usdc',mode:'capped_auto',capMinor:'unlimited',allowedTargets:[walletB]})).status,400);
    assert.equal((await run('configure',{accountId,action:'transfer_base_usdc',mode:'capped_auto',allowedTargets:[walletB]})).status,400);
    assert.equal((await run('configure',{accountId,action:'transfer_base_usdc',mode:'capped_auto',capMinor:'100000',allowedTargets:[walletB]})).ok,true);
    const transfer=(n,amountMinor='65000',payload={to:walletB})=>run('request',{accountId,key:id(n),action:'transfer_base_usdc',amountMinor,payload});
    assert.equal((await transfer(31,'65000',{to:'0x'+'cd'.repeat(20)})).status,403);
    const a=await transfer(31);
    assert.equal(a.state,'auto_ready');
    assert.equal((await transfer(31)).id,a.id);
    assert.equal((await transfer(31,'64000')).status,409);
    const b=await transfer(32);
    const claim=(entry, actor=operator)=>run('claim',{intentId:entry.id,digest:entry.digest},actor);
    assert.equal((await claim(a,guest)).status,404);
    assert.equal((await claim(a)).status,503);

    // Fixture only: demonstrate budget contracts a separately deployed executor would have to use.
    await db.exec("update autocash_game_private.wallet_intent_executors set live=true where action='transfer_base_usdc'");
    assert.equal((await claim(a)).status,403);
    await db.exec("update autocash_game_private.wallet_intent_accounts set ownership_verified_at=now()");
    const outcomes=await Promise.all([claim(a),claim(b)]);
    assert.equal(outcomes.filter(o=>o.state==='claimed').length,1);
    assert.equal(outcomes.filter(o=>o.status===409).length,1);
    const winner=outcomes.find(o=>o.state==='claimed'), loser=winner.id===a.id ? b:a;
    assert.equal((await claim(winner)).status,409);
    const finish=(entry, outcome, extra={})=>run('finish',{intentId:entry.id,executionToken:entry.executionToken,outcome,...extra});
    assert.equal((await finish(winner,'ambiguous')).state,'ambiguous');
    await db.exec("update autocash_game_private.wallet_intents set claimed_at=now()-interval '2 days' where state='ambiguous'");
    assert.equal((await claim(loser)).status,409);
    assert.equal((await finish(winner,'confirmed',{actualMinor:'1',evidenceId:'chain-not-matching'})).state,'ambiguous');
    assert.equal((await claim(loser)).status,409);
    assert.equal((await finish(winner,'definitive_failure',{evidenceId:'provider-definitive-no'})).state,'failed');
    assert.equal((await finish(winner,'definitive_failure',{evidenceId:'provider-definitive-no'})).state,'failed');
    assert.equal((await claim(loser)).state,'claimed');

    assert.equal((await run('configure',{accountId,action:'prepare_sign_exact_x402',mode:'approval',allowedTargets:[]})).ok,true);
    const xr={accountId,key:id(40),action:'prepare_sign_exact_x402',amountMinor:'85000000',payload:{to:walletB,resource:'https://merchant.example/reconcile',requestHash:'ab'.repeat(32)}};
    const need=await run('request',xr);
    assert.equal(need.state,'pending_approval');
    assert.equal((await run('approve',{intentId:need.id,digest:'incorrect'})).status,409);
    assert.equal((await run('approve',{intentId:need.id,digest:need.digest})).state,'approved');
    assert.equal((await claim(need)).status,503);
    assert.equal((await run('request',{...xr,key:id(41),payload:{...xr.payload,resource:'https://safe.example:0@attacker.example/fake'}})).status,400);
    assert.equal((await run('request',{...xr,key:id(41),payload:{...xr.payload,rawSignature:'not-accepted'}})).status,400);

    assert.equal((await run('configure',{accountId,action:'sign_wallet_signin',mode:'capped_auto',capMinor:'100',allowedTargets:['https://merchant.example']})).status,400);
    assert.equal((await run('configure',{accountId,action:'sign_wallet_signin',mode:'manual',allowedTargets:[]})).status,400);
    assert.equal((await run('configure',{accountId,action:'sign_wallet_signin',mode:'manual',allowedTargets:['https://merchant.example']})).ok,true);
    const si={accountId,key:id(50),action:'sign_wallet_signin',amountMinor:'0',payload:{origin:'https://merchant.example',nonce:'abcdefgh123'}};
    assert.equal((await run('request',si)).state,'manual_required');
    assert.equal((await run('request',{...si,key:id(51),payload:{...si.payload,origin:'https://attacker.example'}})).status,403);

    assert.equal((await run('register_account',{accountId:accountId2,kind:'binance_us_spot',locator:'binance-us:account-primary'})).ownershipVerified,false);
    assert.equal((await run('configure',{accountId:accountId2,action:'trade_spot',mode:'manual',allowedTargets:['BTC-USDT']})).ok,true);
    const order={accountId:accountId2,action:'trade_spot',key:id(60),amountMinor:'230000000',payload:{symbol:'BTC-USDT',side:'buy',limitPriceMinor:'23000000000',quantityMinor:'10000'}};
    assert.equal((await run('request',{...order,amountMinor:'1'})).status,400);
    assert.equal((await run('request',order)).state,'manual_required');
  } finally {
    await db.close();
  }
});
