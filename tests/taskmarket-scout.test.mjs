import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('TaskMarket screens bounty pools and preserves the existing scout result', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema autocash_game_private; create role anon; create role authenticated; create schema net;
      create function net.http_get(url text, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$select 7::bigint$$;
      create table net._http_response(id bigint, status_code int, content text, timed_out boolean);
      create function public.is_app_operator() returns boolean language sql as $$select current_user='postgres'$$;
      create function autocash_game_private.moltjobs_scout_tick() returns text language sql as $$select 'scheduled'$$;
      create function autocash_game_private.moltjobs_funding_tick() returns void language plpgsql as $$begin raise exception 'unavailable'; end$$;`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261205023000_taskmarket_opportunity_scout.sql', import.meta.url), 'utf8'));
    const read = async (sql, args = []) => (await db.query(sql, args)).rows[0].v;
    const job = { id:'0x'+'1'.repeat(64), escrowTxHash:'0x'+'2'.repeat(64), referenceCode:'TSK-ABCDEFGH',
      description:'Art brief. The first 20 entries are reviewed.', chainId:4217, reward:'250000',
      expiryTime:'2099-01-01T00:00:00Z', submissionCount:8, phase:'active', status:'open', mode:'bounty',
      taskVisibility:'public', hasAccessPassword:false, stakeRequired:false, stakeBps:0, terms:{stakeRequired:false,stakeBps:0},
      submissionWindowOpen:true, claimedBy:null, awardCount:0 };
    const page = tasks => JSON.stringify({ tasks, hasMore:true });
    const parse = tasks => read('select autocash_game_private.taskmarket_report($1::jsonb,now()) v',[page(tasks)]);
    for (const change of [{submissionCount:20},{stakeRequired:true},{expiryTime:'bad'},{hasAccessPassword:true},{claimedBy:'other'},{terms:{}},{escrowTxHash:'0x'+'0'.repeat(64)}]) {
      assert.equal((await parse([{...job,...change}])).candidates.length,0);
    }
    assert.equal((await parse([job,job])).candidates.length,0);
    const tick = () => read('select autocash_game_private.moltjobs_scheduled_tick() v');
    assert.equal(await tick(),'scheduled');
    await db.query('insert into net._http_response values(7,200,$1,false)',[page([job])]);
    assert.equal(await tick(),'scheduled');
    const report = await read('select report v from autocash_game_private.taskmarket_scout');
    assert.equal(report.candidates[0].listed_pool,0.25);
    assert.equal(report.partial,true);
    await db.exec("update autocash_game_private.taskmarket_scout set due_at=now(); update net._http_response set status_code=503");
    await tick(); await tick();
    assert.equal(await read('select last_status v from autocash_game_private.taskmarket_scout'),'retry');
    assert.deepEqual(await read('select report v from autocash_game_private.taskmarket_scout'),report);
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.rise_taskmarket_opportunities()'),/permission denied/);
  } finally { await db.close(); }
});
