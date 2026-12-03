import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('scheduled MoltJobs funding checks are bounded, service-only, single-use and fail closed', async () => {
  const db = new PGlite();
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
  const tick = () => one('select autocash_game_private.moltjobs_funding_tick() v');
  const lastRun = mode => one(`select to_jsonb(r) v from autocash_game_private.moltjobs_funding_runs r
    where mode=$1 order by started_at desc limit 1`, [mode]);
  const source = (offset, candidates) => db.query(`update autocash_game_private.moltjobs_scout set outcome='complete',
     completed_at=now()-make_interval(secs=>$1::integer), report=jsonb_build_object('candidates',$2::jsonb)`,
    [offset, JSON.stringify(candidates)]);
  const lastRequest = () => one('select to_jsonb(r) v from net.requests r order by id desc limit 1');
  const putReply = (id, content) => db.query('insert into net._http_response values ($1,200,$2,false)', [id, JSON.stringify(content)]);
  const claim = ticket => one('select public.rise_moltjobs_claim_funding($1::uuid) v', [ticket]);
  const client = n => ({ id:`12345678-abcd-1234-abcd-${String(n).padStart(12,'0')}`,budget:'5.000000',
    reportedEscrowTxHash:`0x${String(n).padStart(64,'0')}` });
  const historical = { id:'078f1c4a-37b9-4957-b8f7-b73dd32d90ed',budget:'5',
    reportedEscrowTxHash:'0x87e2fa3d94738525fba80d5b3463afd93a9c4324dc415f5d0d8de1f8552038d8' };
  const control = () => one('select autocash_game_private.moltjobs_queue_funding_control() v');
  const proof = (candidate, changes={}) => ({ id:candidate.id, result:{ id:candidate.id,
    depositTx:candidate.reportedEscrowTxHash,finalizedBlock:'1234',grossAtomic:'5000000',
    workerAmountAtomic:'4750000',feeAtomic:'250000',lockedUnassigned:true,
    assigned:false,released:false,refunded:false,disputed:false,...changes } });
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema cron; create schema net; create schema extensions; create schema autocash_game_private;
      create table cron.jobs(name text primary key,schedule text,command text);
      create function cron.schedule(text,text,text) returns bigint language sql as $$
        insert into cron.jobs values ($1,$2,$3) on conflict (name) do update
        set schedule=excluded.schedule, command=excluded.command returning 1::bigint
      $$;
      create table net._http_response(id bigint primary key,status_code integer,content text,timed_out boolean);
      create table net.requests(id bigint generated always as identity primary key,url text,headers jsonb,body jsonb,timeout_ms int);
      create function net.http_get(url text,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$
        insert into net.requests(url,headers,timeout_ms) values ($1,$2,$3) returning id
      $$;
      create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$
        insert into net.requests(url,body,headers,timeout_ms) values ($1,$2,$3,$4) returning id
      $$;
      -- PGlite stand-in for production pgcrypto; preserve deterministic strictness for ACL/ticket tests.
      create function extensions.digest(text,text) returns bytea language sql immutable strict as $$
        select decode(md5($1),'hex')
      $$;
      create function public.is_app_operator() returns boolean language sql as $$ select false $$;
      create function public.autocash_game_ledger_v1(text,jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;
    `);
    for (const filename of [
      '20261202231000_rise_omni_controller.sql','20261205002000_rise_moltjobs_scout.sql',
      '20261205003000_rise_moltjobs_funding_worker.sql',
    ]) await db.exec(await readFile(new URL('../supabase/migrations/'+filename, import.meta.url), 'utf8'));

    assert.equal(await one("select count(*)::int v from cron.jobs where name='rise-moltjobs-scout'"),1);
    assert.equal(await one("select command v from cron.jobs where name='rise-moltjobs-scout'"),
      'select autocash_game_private.moltjobs_scheduled_tick()');
    await source(600,[]);
    assert.equal(await tick(),1);
    assert.equal((await lastRun('discovery')).outcome,'no_candidates');
    assert.equal(await tick(),0);
    assert.equal(await one('select count(*)::int v from net.requests'),0);

    await source(500,[{...client(1),detail:'omit untrusted data'},{...client(2)},client(3),client(4)]);
    assert.equal(await tick(),1);
    assert.equal(await tick(),0);
    const first = await lastRequest();
    assert.equal(first.url,'https://bydbweyercozwdxcbase.supabase.co/functions/v1/moltjobs-funding');
    assert.deepEqual(first.headers,{'Content-Type':'application/json'});
    assert.deepEqual(Object.keys(first.body),['ticket']);
    assert.equal(first.timeout_ms,60000);
    assert.doesNotMatch(JSON.stringify(await lastRun('discovery')),new RegExp(first.body.ticket));
    for(const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(claim(first.body.ticket),/permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.query('select * from autocash_game_private.moltjobs_funding_runs'),/permission denied/);
    assert.equal(await claim('00000000-0000-0000-0000-000000000000'),null);
    assert.deepEqual(await claim(first.body.ticket),{mode:'discovery',candidates:[client(1),client(2),client(3)]});
    assert.equal(await claim(first.body.ticket),null);
    await db.exec('reset role');
    const good={checks:[proof(client(1)),{id:client(2).id,result:{reject:'listing_changed'}},proof(client(3))]};
    await putReply(first.id,good);
    assert.equal(await tick(),1);
    assert.equal((await lastRun('discovery')).outcome,'complete');
    assert.deepEqual((await lastRun('discovery')).report,good);

    await source(400,[client(4)]);
    assert.equal(await tick(),1);
    const unclaimed=await lastRequest();
    await putReply(unclaimed.id,{checks:[proof(client(4))]});
    assert.equal(await tick(),1);
    assert.equal((await lastRun('discovery')).outcome,'failed');
    assert.equal((await lastRun('discovery')).report,null);

    await source(300,[client(5)]);
    assert.equal(await tick(),1);
    const mismatched=await lastRequest();
    assert.ok(await claim(mismatched.body.ticket));
    await putReply(mismatched.id,{checks:[proof(client(5),{grossAtomic:'10000000'})]});
    assert.equal(await tick(),1);
    assert.equal((await lastRun('discovery')).outcome,'failed');

    await source(200,[client(6)]);
    assert.equal(await tick(),1);
    const expired=await lastRequest();
    await db.exec("update autocash_game_private.moltjobs_funding_runs set expires_at=now()-interval '1 second' where outcome='queued'");
    assert.equal(await claim(expired.body.ticket),null);
    assert.equal(await tick(),1);
    assert.equal((await lastRun('discovery')).outcome,'failed');

    const historicalRunId=await control();
    assert.ok(historicalRunId);
    assert.equal(await control(),null);
    const historic=await lastRequest();
    assert.deepEqual(await claim(historic.body.ticket),{mode:'historical_control',candidates:[historical]});
    const historicalReply={checks:[proof(historical,{lockedUnassigned:false,assigned:true,released:true})]};
    await putReply(historic.id,historicalReply);
    assert.equal(await tick(),1);
    assert.equal((await lastRun('historical_control')).outcome,'complete');
    assert.deepEqual((await lastRun('historical_control')).report,historicalReply);
    assert.equal((await lastRun('discovery')).outcome,'failed');

    // A proof-side exception cannot roll back network work enqueued by discovery.
    await db.exec(`create or replace function autocash_game_private.moltjobs_funding_tick()
      returns integer language plpgsql as $$ begin raise exception 'test-only proof failure'; end; $$;
      update autocash_game_private.moltjobs_scout set request_id=null,next_run_at=now()-interval '1 second';`);
    assert.equal(await one('select autocash_game_private.moltjobs_scheduled_tick() v'),'scan_queued');
    assert.equal((await lastRequest()).url,'https://api.moltjobs.io/v1/jobs?status=OPEN&limit=100');
    assert.ok(await one('select request_id v from autocash_game_private.moltjobs_scout'));
  } finally {
    await db.close();
  }
});
