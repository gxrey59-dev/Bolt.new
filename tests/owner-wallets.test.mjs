import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('trade and swarm destination settings accept only the two owner EVM wallets', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema autocash_game_private;
      create table public.withdrawal_config(id integer primary key, destination_address text);
      create table public.defi_swarm_wallet(id integer primary key, cold_address text);`);
    for (const name of ['20261202141000_rise_vault_wallet_settings.sql', '20261202150000_rise_owner_wallet_destinations.sql']) {
      await db.exec(await readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
    }
    const first='0x'+'ab'.repeat(20), second='0x'+'cd'.repeat(20), other='0x'+'ef'.repeat(20);
    await db.query('insert into autocash_game_private.wallet_settings(primary_evm,secondary_evm) values ($1,$2)', [first,second]);
    await db.query('insert into public.withdrawal_config values (1,$1)', ['0x' + first.slice(2).toUpperCase()]);
    await db.query('insert into public.defi_swarm_wallet values (1,$1)', [second]);
    await assert.rejects(db.query('update public.withdrawal_config set destination_address=$1', [other]), /owner treasury allowlist/);
    await assert.rejects(db.query('update public.defi_swarm_wallet set cold_address=$1', [other]), /owner treasury allowlist/);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.rise_is_owner_evm_destination($1)', [first]), /permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select public.rise_is_owner_evm_destination($1) as allowed', [first])).rows[0].allowed, true);
    assert.equal((await db.query('select public.rise_is_owner_evm_destination($1) as allowed', [other])).rows[0].allowed, false);
  } finally { await db.close(); }
});
