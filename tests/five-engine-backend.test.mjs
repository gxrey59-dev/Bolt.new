import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema autocash_game_private; create schema cron; create schema net;
    create table cron.job(jobid bigint generated always as identity primary key, jobname text, username text default current_user,
      schedule text, command text, active boolean not null default true, unique(jobname, username));
    create table cron.job_run_details(runid bigint generated always as identity primary key, jobid bigint,
      status text, start_time timestamptz, end_time timestamptz, return_message text);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job(jobname,schedule,command) values($1,$2,$3)
      on conflict(jobname,username) do update set schedule=excluded.schedule,command=excluded.command returning jobid
    $$;
    create function cron.alter_job(job_id bigint, command text default null, active boolean default null)
      returns void language sql as $$update cron.job j set command=coalesce($2,j.command),active=coalesce($3,j.active) where j.jobid=$1$$;
    create function public.is_app_operator() returns boolean language sql stable as $$select current_setting('test.operator',true)='yes'$$;
    create table autocash_game_private.omni_controller(singleton boolean,request_id bigint,failures int,last_success_at timestamptz);
    create table autocash_game_private.moltjobs_scout(singleton boolean,outcome text,completed_at timestamptz);
    create table autocash_game_private.moltjobs_funding_runs(id uuid primary key default gen_random_uuid(),
      mode text,outcome text,started_at timestamptz,completed_at timestamptz,report jsonb);
    create table autocash_game_private.engine_calls(name text);
    create function autocash_game_private.moltjobs_scout_tick() returns text language plpgsql as $$
      begin raise exception 'fixture discovery error'; end
    $$;
    create function autocash_game_private.moltjobs_funding_tick() returns void language sql as $$
      insert into autocash_game_private.engine_calls values('proof')
    $$;
    select cron.schedule('rise-omni-controller','* * * * *','original omni command');
    select cron.schedule('rise-pit-radio-watchdog','* * * * *','original watchdog command');
    select cron.schedule('rise-moltjobs-scout','* * * * *','select autocash_game_private.moltjobs_scheduled_tick()');
  `);
  await db.exec(await migration('20261205023000_taskmarket_opportunity_scout'));
  await db.exec(`create or replace function autocash_game_private.taskmarket_tick() returns text language sql as $$
    insert into autocash_game_private.engine_calls values('taskmarket') returning name
  $$;`);
  return db;
}

test('a discovery exception no longer prevents independent proof and TaskMarket ticks', async t => {
  const db = await fixture(t);
  const initial = (await db.query("select jobid,command from cron.job where jobname='rise-moltjobs-scout'")).rows[0];
  await assert.rejects(db.exec(initial.command), /fixture discovery error/);
  assert.deepEqual((await db.query('select name from autocash_game_private.engine_calls')).rows, []);

  await db.exec(await migration('20261205025000_rise_five_engines'));
  const rows = (await db.query('select jobid,jobname,schedule,command,active from cron.job order by jobid')).rows;
  assert.equal(rows.length, 5);
  assert.equal(rows[0].command, 'original omni command');
  assert.equal(rows[1].command, 'original watchdog command');
  assert.equal(rows[2].jobid, initial.jobid);
  assert.ok(rows.every(row => row.schedule === '* * * * *' && row.active));
  await assert.rejects(db.exec(rows[2].command), /fixture discovery error/);
  await db.exec(rows[3].command);
  await db.exec(rows[4].command);
  assert.deepEqual((await db.query('select name from autocash_game_private.engine_calls order by name')).rows,
    [{ name: 'proof' }, { name: 'taskmarket' }]);
});

test('an operator-disabled scout stays disabled when it is split', async t => {
  const db = await fixture(t);
  await db.exec("update cron.job set active=false where jobname='rise-moltjobs-scout'");
  await db.exec(await migration('20261205025000_rise_five_engines'));
  assert.deepEqual((await db.query('select jobname from cron.job where not active order by jobname')).rows,
    ['rise-escrow-proof', 'rise-moltjobs-scout', 'rise-taskmarket-scout'].map(jobname => ({ jobname })));
});

test('the read-only operator snapshot separates engine outcomes from cron health and excludes raw proof data', async t => {
  const db = await fixture(t);
  await db.exec(await migration('20261205025000_rise_five_engines'));
  await db.exec(`
    insert into autocash_game_private.omni_controller values(true,null,1,now()-interval '1 hour');
    insert into autocash_game_private.moltjobs_scout values(true,'complete',now()-interval '10 minutes');
    insert into autocash_game_private.moltjobs_funding_runs(mode,outcome,started_at,completed_at,report) values
      ('discovery','no_candidates',now()-interval '1 hour',now()-interval '1 hour',null),
      ('historical_control','complete',now(),now(),'{"private":"fixture"}');
    insert into cron.job_run_details(jobid,status,start_time,end_time,return_message)
      select jobid,'succeeded',now()-interval '1 minute',now()-interval '1 minute','fixture-return-message'
        from cron.job where jobname in ('rise-omni-controller','rise-escrow-proof');
    insert into cron.job_run_details(jobid,status,start_time,end_time)
      select jobid,'succeeded',now()-interval '4 minutes',now()-interval '4 minutes'
        from cron.job where jobname='rise-pit-radio-watchdog';
    insert into cron.job_run_details(jobid,status,start_time,end_time)
      select jobid,'failed',now(),now() from cron.job where jobname='rise-moltjobs-scout';
    insert into cron.job_run_details(jobid,status,start_time,end_time)
      select jobid,'running',now(),null from cron.job where jobname='rise-taskmarket-scout';
  `);
  const read = () => db.query('select public.rise_engine_status() as snapshot');
  await db.exec('set role anon');
  await assert.rejects(read(), /permission denied/);
  await db.exec('set role authenticated');
  await assert.rejects(read(), /Operator access required/);
  await db.exec("set test.operator='yes'; begin read only");
  const { snapshot } = (await read()).rows[0];
  await db.exec('commit');
  assert.equal(snapshot.version, 1);
  assert.ok(Number.isFinite(Date.parse(snapshot.checkedAt)));
  assert.deepEqual(snapshot.engines.map(({id,outcome,clock}) => [id,outcome,clock]), [
    ['superteam','retry','running'], ['moltjobs','complete','failed'], ['taskmarket','scheduled','unknown'],
    ['escrow_proof','no_candidates','running'], ['pit_watchdog','complete','stale'],
  ]);
  assert.ok(snapshot.engines.every(engine => Object.keys(engine).sort().join(',') === 'clock,id,observedAt,outcome,tickAt'));
  assert.equal(snapshot.engines[2].tickAt, null);
  assert.equal(snapshot.engines[2].observedAt, null);
  assert.doesNotMatch(JSON.stringify(snapshot), /fixture|return_message|report/);
});
