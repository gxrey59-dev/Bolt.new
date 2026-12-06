import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('operator permission gates new live entries and preserves exits, limits and conflicting updates', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema autocash_game_private; create schema auth; create schema cron;
      create role anon; create role authenticated; create role service_role;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function public.is_app_operator() returns boolean language sql as 'select false';
      create table cron.job(jobname text, active boolean);
      insert into cron.job values ('binance-feed-scan',true);
      create table public.strategy_config(id int, paper_mode boolean, kill_switch boolean, max_position_pct numeric, max_daily_loss_pct numeric);
      insert into public.strategy_config values (1,false,false,10,5);
      create table public.live_entry_attempts(id int primary key);`);
    const migration = await readFile(new URL('../supabase/migrations/20261205012000_god_mode_entries.sql',import.meta.url),'utf8');
    await db.exec(migration);
    const control = async (action,revision=null) => (await db.query('select public.rise_god_mode($1,$2) as c',[action,revision])).rows[0].c;
    await assert.rejects(control('stop',0),/Operator access/);
    await db.exec("create or replace function public.is_app_operator() returns boolean language sql as 'select true'");
    assert.equal((await control('status')).enabled,true);
    await db.exec('insert into public.live_entry_attempts values (1)');
    assert.equal((await control('stop',0)).revision,1);
    await assert.rejects(db.exec('insert into public.live_entry_attempts values (2)'),/stopped/);
    await db.exec('update public.live_entry_attempts set id=3 where id=1');
    await assert.rejects(control('start',0),/changed/);
    await db.exec('update public.strategy_config set kill_switch=true');
    await assert.rejects(control('start',1),/required/);
    await db.exec('update public.strategy_config set kill_switch=false');
    assert.equal((await control('start',1)).enabled,true);
    await db.exec('insert into public.live_entry_attempts values (4); update public.strategy_config set kill_switch=true');
    await assert.rejects(db.exec('insert into public.live_entry_attempts values (5)'),/blocked/);
    const result=await db.query('select max_position_pct,max_daily_loss_pct from public.strategy_config');
    assert.deepEqual(result.rows,[{max_position_pct:'10',max_daily_loss_pct:'5'}]);
  } finally { await db.close(); }
});
