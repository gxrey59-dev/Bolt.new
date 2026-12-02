import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const file = new URL('../supabase/migrations/20261202133500_rise_vault_ledger.sql', import.meta.url);
const db = new PGlite();
await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
await db.exec(await readFile(file, 'utf8'));
const call = async (action,args = {}) => (await db.query(
  'select public.autocash_game_ledger_v1($1,$2::jsonb) as result', [action,JSON.stringify(args)],
)).rows[0].result;
const primary='0x'+'a'.repeat(40), payer='0x'+'b'.repeat(40), dest='0x'+'c'.repeat(40);
const saleHash='0x'+'a'.repeat(64), sweepHash='0x'+'b'.repeat(64);
const one='00000000-0000-4000-8000-000000000001', two='00000000-0000-4000-8000-000000000002';
const sweep='00000000-0000-4000-8000-000000000003';

test('ledger restrictions, settlement uniqueness and sweep reservation without a chain write', async () => {
  await db.exec('set role anon');
  await assert.rejects(call('summary'), /permission denied/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(call('summary'), /permission denied/);
  await db.exec('reset role; set role service_role');
  assert.deepEqual(await call('summary'),{verifiedOrdersCount:0,verifiedOrdersRevenueUsd:0});
  const sale = { slug:'ref',offer_title:'Real service', price_cents:2500, recipient:primary, payer, prospect_name:'', prospect_contact:'' };
  const a=await call('issue',{...sale,id:one}), b=await call('issue',{...sale,id:two});
  assert.notEqual(a.amount,b.amount);
  assert.match((await call('prepare',{id:sweep,payer:primary,recipient:dest,amount:1})).error,/exceeds/);
  assert.equal(await call('settle',{id:one,hash:saleHash}),true);
  assert.equal(await call('settle',{id:two,hash:saleHash}),false);
  const open=await call('prepare',{id:sweep,payer:primary,recipient:dest,amount:4250000});
  assert.equal(open.amount,4250000);
  assert.match((await call('prepare',{id:two,payer:primary,recipient:dest,amount:1})).error,/reconciliation/);
  assert.equal(await call('reserve',{id:sweep,payer:primary,hash:sweepHash}),true);
  assert.equal(await call('cancel',{id:sweep,payer:primary}),false);
  assert.equal((await call('sweep_status',{payer:primary})).eligibleUnits,a.amount);
  assert.equal(await call('finish',{id:sweep,payer:primary,hash:sweepHash}),true);
  assert.equal((await call('sweep_status',{payer:primary})).eligibleUnits,a.amount-open.amount);
  assert.deepEqual(await call('summary'),{verifiedOrdersCount:1,verifiedOrdersRevenueUsd:25});
  await db.exec('reset role');
});
