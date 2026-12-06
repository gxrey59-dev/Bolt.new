import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('MoltJobs headless bridge queues only bounded GETs, classifies client jobs, and preserves private stale evidence', async () => {
  const db = new PGlite();
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema cron; create schema net;
      create schema autocash_game_private;
      create table cron.jobs(name text primary key,schedule text,command text);
      create function cron.schedule(text,text,text) returns bigint language sql as $$
        insert into cron.jobs values ($1,$2,$3) returning 1::bigint
      $$;
      create table net._http_response(id bigint primary key,status_code integer,content text,timed_out boolean);
      create table net.requests(id bigint generated always as identity primary key,url text,headers jsonb,timeout_ms int);
      create function net.http_get(url text,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$
        insert into net.requests(url,headers,timeout_ms) values ($1,$2,$3) returning id
      $$;
      create function public.is_app_operator() returns boolean language sql as $$ select current_setting('omni.operator', true)='yes' $$;
      create function public.autocash_game_ledger_v1(text,jsonb) returns jsonb language sql as $$ select '{"verifiedOrdersCount":0}'::jsonb $$;
    `);
    for (const file of ['20261202231000_rise_omni_controller.sql','20261205002000_rise_moltjobs_scout.sql']) {
      await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
    }
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.rise_omni_control(false)'), /Operator access required/);
    await assert.rejects(db.query('select * from autocash_game_private.moltjobs_scout'), /permission denied/);
    await db.exec("reset role; set omni.operator='yes'");
    assert.equal(await one("select has_table_privilege('authenticated','autocash_game_private.moltjobs_scout','SELECT') v"),false);
    assert.equal(await one('select count(*)::int v from cron.jobs'),2);
    const tick = () => one('select autocash_game_private.moltjobs_scout_tick() v');
    const status = () => one('select public.rise_omni_control(false) v');
    const respond = (id,statusCode,body) => db.query("insert into net._http_response values ($1,$2,$3,false)",[id,statusCode,body]);
    assert.equal(await tick(),'scan_queued');
    assert.equal(await tick(),'waiting');
    const request = await one('select to_jsonb(r) v from net.requests r');
    assert.equal(request.url,'https://api.moltjobs.io/v1/jobs?status=OPEN&limit=100');
    assert.deepEqual(request.headers,{Accept:'application/json'});
    assert.equal(request.timeout_ms,12000);

    const id = n => `12345678-abcd-1234-abcd-${String(n).padStart(12,'0')}`;
    const live = { id:id(1), status:'OPEN', purpose:'MARKETPLACE', participationMode:'BID',
      chainId:8453, tokenAddress:'0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      paymentProvider:'ON_CHAIN_USDC',funded:true, budgetUsdc:'4.940001',
      escrowTxHash:'0x'+'12'.repeat(32), deadlineAt:new Date(Date.now()+86400000).toISOString(),
      inputData:{ sensitive:'Never echo user-supplied brief content' },title:'untrusted text' };
    await respond(1,200,JSON.stringify({meta:{hasMore:true},data:[
      live, {...live,id:id(2),funded:false}, {...live,id:id(3),purpose:'PLATFORM_REFERRAL',participationMode:'AUTOMATIC_FORUM_REWARD'},
      {...live,id:id(4),funded:'true'}, {...live,id:id(5),chainId:84532},
      {...live,id:id(6),escrowTxHash:'0x'+'0'.repeat(64)}, {...live,id:id(7),deadlineAt:'2020-01-01T00:00:00Z'},
      {...live,id:id(8),agentId:id(99)}, {...live,id:id(9)}, {...live,id:id(9),funded:false},
      {...live,id:id(10),tokenAddress:'0x'+'a'.repeat(40)}, {...live,id:id(11),budgetUsdc:'-1'},
    ]}));
    assert.equal(await tick(),'scan_complete');
    const initial=await status();
    assert.equal(initial.latestEvidence,null);
    const bridge=initial.headlessBridge;
    assert.equal(bridge.submissionsEnabled,false);
    assert.equal(bridge.outcome,'complete');
    assert.equal(bridge.report.checked,12);
    assert.equal(bridge.report.providerFunded,1);
    assert.equal(bridge.report.unfunded,1);
    assert.equal(bridge.report.notClientBid,1);
    assert.equal(bridge.report.invalid,7);
    assert.equal(bridge.report.duplicateRows,2);
    assert.equal(bridge.report.truncated,true);
    assert.equal(bridge.report.candidates[0].budget,'4.940001');
    assert.deepEqual(Object.keys(bridge.report.candidates[0]).sort(),['budget','deadline','id','reportedEscrowTxHash']);
    assert.equal(await tick(),'scheduled');

    const due = () => db.exec("update autocash_game_private.moltjobs_scout set next_run_at=now()-interval '10 seconds'");
    await due();
    assert.equal(await tick(),'scan_queued');
    await respond(2,200,JSON.stringify({data:[],meta:{hasMore:'false'}}));
    assert.equal(await tick(),'retry_scheduled');
    let stale=(await status()).headlessBridge;
    assert.equal(stale.outcome,'retry');
    assert.equal(stale.httpStatus,200);
    assert.deepEqual(stale.report,bridge.report);
    assert.equal(await tick(),'scheduled');

    await due();
    assert.equal(await tick(),'scan_queued');
    await db.exec("update autocash_game_private.moltjobs_scout set started_at=now()-interval '3 minutes'");
    assert.equal(await tick(),'retry_scheduled');
    stale=(await status()).headlessBridge;
    assert.equal(stale.httpStatus,null);
    assert.deepEqual(stale.report,bridge.report);

    await due();
    assert.equal(await tick(),'scan_queued');
    await respond(4,200,JSON.stringify({data:[],meta:{hasMore:false}}));
    assert.equal(await tick(),'scan_complete');
    assert.equal((await status()).headlessBridge.report.checked,0);
    assert.equal(await one('select count(*)::int v from net.requests'),4);
  } finally {
    await db.close();
  }
});
