import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('a paid job stays private until settlement and fulfills only once per receipt', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role');
    for (const file of ['20261202133500_rise_vault_ledger.sql','20261202141000_rise_vault_wallet_settings.sql','20261202161000_rise_paid_delivery.sql']) {
      await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
    }
    const primary='0x'+'a'.repeat(40), secondary='0x'+'b'.repeat(40), buyer='0x'+'c'.repeat(40);
    const hash='0x'+'d'.repeat(64);
    await db.query('insert into autocash_game_private.wallet_settings (primary_evm,secondary_evm) values ($1,$2)',[primary,secondary]);
    const call=async (action,args)=> (await db.query(
      'select public.rise_paid_delivery($1,$2::jsonb) as value',[action,JSON.stringify(args)]
    )).rows[0].value;
    const first={id:'00000000-0000-4000-8000-000000000001',payer:buyer,business_name:'Bicycle Shop',contact_email:'sales@example.com'};
    const second={...first,id:'00000000-0000-4000-8000-000000000002'};
    await db.exec('set role anon');
    await assert.rejects(call('issue',first),/permission denied/);
    await db.exec('reset role; set role service_role');
    assert.deepEqual(await call('issue',{...first,payer:primary}),{error:'invalid_payer'});
    const invoice=await call('issue',first);
    assert.equal(invoice.recipient,primary);
    assert.equal(invoice.amount,195000001);
    assert.equal((await call('issue',second)).amount,195000002);
    assert.equal(await call('download',{id:first.id,hash}),null);
    assert.deepEqual(await call('queue',{id:first.id,hash}),{queued:true});
    assert.equal(await call('download',{id:first.id,hash}),null);
    const product=await call('fulfill',{id:first.id,hash});
    assert.equal(product.state,'fulfilled');
    assert.deepEqual(await call('fulfill',{id:first.id,hash}),product);
    assert.equal(await call('fulfill',{id:second.id,hash}),null);
    assert.deepEqual(await call('download',{id:first.id,hash}),product);
    assert.equal(await call('download',{id:first.id,hash:'0x'+'e'.repeat(64)}),null);
    const r=await db.query("select public.autocash_game_ledger_v1('summary','{}') as value");
    assert.deepEqual(r.rows[0].value,{verifiedOrdersCount:1,verifiedOrdersRevenueUsd:195});
  } finally { await db.close(); }
});
