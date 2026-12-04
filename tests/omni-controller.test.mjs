import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Omni queues once, requires operator, retries failed reads, deduplicates leads and records only ledger revenue', async () => {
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
  } finally {
    await db.close();
  }
});
