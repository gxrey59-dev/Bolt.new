import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('old catalog and sales feed are inaccessible outside the owner endpoint', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.nft_collection(id int primary key);
      insert into public.nft_collection values (1);
      create function public.get_recent_nft_sales() returns int language sql security definer as 'select 1';
      grant select on public.nft_collection to anon, authenticated, service_role;
      grant execute on function public.get_recent_nft_sales() to anon, authenticated;
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261202134600_private_collectibles.sql', import.meta.url), 'utf8'));
    for (const role of ['anon','authenticated']) {
      await db.exec('reset role; set role ' + role);
      await assert.rejects(db.query('select * from public.nft_collection'), /permission denied/);
      await assert.rejects(db.query('select public.get_recent_nft_sales()'), /permission denied/);
    }
    await db.exec('reset role; set role service_role');
    assert.deepEqual((await db.query('select * from public.nft_collection')).rows, [{id:1}]);
  } finally { await db.close(); }
});
