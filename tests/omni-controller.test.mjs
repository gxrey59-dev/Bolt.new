import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Omni queues once, requires operator, retries failed reads, deduplicates leads and records only ledger revenue', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema cron; create schema net;
      create schema autocash_game_private;
      create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
      create table net._http_response(id bigint primary key,status_code integer,content text,timed_out boolean);
      create sequence net.ids;
      create function net.http_get(url text,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$ select nextval('net.ids') $$;
      create function public.is_app_operator() returns boolean language sql as $$ select current_setting('omni.operator', true)='yes' $$;
      create function public.autocash_game_ledger_v1(text,jsonb) returns jsonb language sql as $$ select '{"verifiedOrdersCount":1,"verifiedOrdersRevenueUsd":7.5}'::jsonb $$;
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261202231000_rise_omni_controller.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261205004000_omni_human_review_candidates.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261205005000_wolverine_scout_recovery.sql', import.meta.url), 'utf8'));
    const one = async (sql, values = []) => (await db.query(sql, values)).rows[0].v;
    await assert.rejects(db.query('select public.rise_omni_control(true)'), /Operator access required/);
    await db.exec("set omni.operator='yes'");
    assert.equal((await one('select public.rise_omni_control(true) v')).action, 'scan_queued');
    assert.equal((await one('select public.rise_omni_control(true) v')).action, 'waiting_for_provider');
    await db.exec("insert into net._http_response values (1,503,'down',false)");
    let r = await one('select public.rise_omni_control(true) v');
    assert.equal(r.action, 'retry_scheduled');
    assert.equal(r.failures, 1);
    assert.equal((await one('select public.rise_omni_control(true) v')).action, 'scheduled');
    assert.equal(await one('select last_value::int v from net.ids'), 1);
    await db.exec("update autocash_game_private.omni_controller set next_run_at=now() - interval '1 second'");
    assert.equal(await one('select autocash_game_private.omni_tick(false) v'), 'scan_queued');
    const lead = { slug: 'valid-lead', title: 'Valid skill bounty', token: 'USDC', rewardAmount: 200,
      deadline: new Date(Date.now()+86_400_000).toISOString(), agentAccess: 'AGENT_ALLOWED', status: 'OPEN', isWinnersAnnounced: false };
    const human = { ...lead, slug: 'human-lead', agentAccess: 'HUMAN_ONLY' };
    const rows = [lead, lead, human, { ...human, agentAccess: 'AGENT_ALLOWED' },
      { ...lead, slug: 'closed-lead', status: 'CLOSED' }, { ...human, slug: 'paid-membership', isPro: true }];
    await db.query("insert into net._http_response values (2,200,$1,false)", [JSON.stringify(rows)]);
    assert.equal(await one('select autocash_game_private.omni_tick(false) v'), 'scan_complete');
    r = await one('select public.rise_omni_control(false) v');
    assert.equal(r.failures, 0);
    assert.equal(r.latestEvidence.listingsChecked, rows.length);
    assert.deepEqual(r.latestEvidence.reviewCandidates.map(x => x.slug), ['valid-lead']);
    assert.deepEqual(r.latestEvidence.humanReviewCandidates.map(x => x.slug), ['human-lead']);
    assert.equal(r.latestEvidence.orderLedger.verifiedOrdersRevenueUsd, 7.5);
    assert.equal(await one('select count(*)::int v from autocash_game_private.omni_controller_events'), 4);

    const tick = () => one('select autocash_game_private.omni_tick(false) v');
    const ready = () => db.exec("update autocash_game_private.omni_controller set next_run_at=now()-interval '1 minute'");
    const latest = () => one('select public.rise_omni_control(false) v');
    const queuedResponse = async () => {
      await ready();
      assert.equal(await tick(), 'scan_queued');
      await db.query('insert into net._http_response select request_id,200,$1,false from autocash_game_private.omni_controller', [JSON.stringify([lead])]);
    };

    await t.test('transport exceptions back off durably, leave prior evidence intact, and recover once', async () => {
      await db.exec('alter function net.http_get(text,jsonb,integer) rename to unavailable_get');
      for (const attempts of [1, 2, 3, 4, 5, 5]) {
        await ready();
        assert.equal(await tick(), 'retry_scheduled');
        const snapshot = await latest();
        assert.equal(snapshot.pending, false);
        assert.equal(snapshot.failures, attempts);
        assert.equal(snapshot.latestEvidence.orderLedger.verifiedOrdersRevenueUsd, 7.5);
        const delayMinutes = await one('select round(extract(epoch from next_run_at-now())/60)::int v from autocash_game_private.omni_controller');
        assert.equal(delayMinutes, Math.min(30, 2 ** attempts));
        assert.equal((await one('select public.rise_omni_control(true) v')).action, 'scheduled');
      }
      const failure = await one("select evidence v from autocash_game_private.omni_controller_events order by id desc limit 1");
      assert.equal(failure.stage, 'enqueue');
      assert.equal(failure.sqlState, '42883');
      await db.exec('alter function net.unavailable_get(text,jsonb,integer) rename to http_get');
      await queuedResponse();
      assert.equal(await tick(), 'scan_complete');
      assert.equal(await tick(), 'scheduled');
      assert.equal((await latest()).failures, 0);
      assert.equal(await one("select count(*)::int v from autocash_game_private.omni_controller_events where state='queued'"), 3);
    });

    await t.test('missing response store keeps the request until expiry, then backs off', async () => {
      await ready();
      assert.equal(await tick(), 'scan_queued');
      await db.exec('alter table net._http_response rename to unavailable_response');
      assert.equal(await tick(), 'waiting_for_provider');
      assert.equal((await latest()).pending, true);
      await db.exec("update autocash_game_private.omni_controller set started_at=now()-interval '3 minutes'");
      assert.equal(await tick(), 'retry_scheduled');
      assert.equal((await latest()).pending, false);
      assert.equal(await one("select evidence->>'stage' v from autocash_game_private.omni_controller_events order by id desc limit 1"), 'response');
      await db.exec('alter table net.unavailable_response rename to _http_response');
    });

    await t.test('ledger degradation preserves sourced leads and keeps earnings unknown until a valid summary returns', async () => {
      await db.exec('alter function public.autocash_game_ledger_v1(text,jsonb) rename to unavailable_ledger');
      await queuedResponse();
      assert.equal(await tick(), 'scan_complete');
      let evidence = (await latest()).latestEvidence;
      assert.deepEqual(evidence.reviewCandidates.map(row => row.slug), ['valid-lead']);
      assert.equal(evidence.orderLedger, null);
      assert.equal(evidence.orderLedgerStatus, 'unavailable');

      await db.exec(`create function public.autocash_game_ledger_v1(text,jsonb) returns jsonb language sql
        as $$ select '{"verifiedOrdersCount":1,"verifiedOrdersRevenueUsd":"unknown"}'::jsonb $$`);
      await queuedResponse();
      assert.equal(await tick(), 'scan_complete');
      assert.equal((await latest()).latestEvidence.orderLedger, null);
      await db.exec('drop function public.autocash_game_ledger_v1(text,jsonb); alter function public.unavailable_ledger(text,jsonb) rename to autocash_game_ledger_v1');
      await queuedResponse();
      assert.equal(await tick(), 'scan_complete');
      evidence = (await latest()).latestEvidence;
      assert.equal(evidence.orderLedgerStatus, 'available');
      assert.equal(evidence.orderLedger.verifiedOrdersRevenueUsd, 7.5);
    });
  } finally {
    await db.close();
  }
});
