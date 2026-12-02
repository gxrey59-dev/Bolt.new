import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('SANDBOX pause gates intake, queue writes, direct payment claims and payout preparation', async () => {
  const db = new PGlite();
  const ddl = await readFile(new URL('../supabase/migrations/20261204000100_rise_rail_pause.sql',import.meta.url),'utf8');
  try {
    await db.exec(`create role anon; create role authenticated;create schema autocash_game_private;
      set search_path=autocash_game_private,public;
      create table pit_agent_control(singleton boolean primary key, stopped boolean not null);
      create table pit_radio_jobs(id int, price_minor int);
      create table agent_merchant_receipts(id int);
      create table sweeps(id int);
      insert into pit_agent_control values(true,false);
      insert into pit_radio_jobs values(1,0);`);
    await db.exec(ddl);
    await assert.rejects(db.query('insert into pit_radio_jobs values(2,5)'),/requires wallet controls/);
    await assert.rejects(db.query('insert into agent_merchant_receipts values(1)'),/payments closed/);
    await db.query('update pit_agent_control set stopped=true');
    for (const sql of ['insert into pit_radio_jobs values(2,0)','update pit_radio_jobs set id=2',
      'insert into agent_merchant_receipts values(1)','insert into sweeps values(1)']) {
      await assert.rejects(db.query(sql),/Router paused/);
    }
    await db.query('update pit_agent_control set stopped=false');
    await db.query('insert into pit_radio_jobs values(2,0)');
    await db.query('insert into sweeps values(1)');
    assert.equal((await db.query('select count(*)::int n from pit_radio_jobs')).rows[0].n,2);
  } finally {await db.close();}
});
