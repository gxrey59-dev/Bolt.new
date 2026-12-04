import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reportScout, runScout, scout, WORKERS } from './rise-soldiers.mjs';

const valid = { slug: 'graphic-design', title: 'Art direction', token: 'USDC', rewardAmount: 250,
  deadline: '2099-01-01T05:00:00Z', agentAccess: 'AGENT_ALLOWED', status: 'OPEN', isWinnersAnnounced: false };
test('100 slots, capped and deduplicated; only eligible listings remain', () => {
  const r = scout([valid, {...valid}, {...valid, slug:'unpaid', rewardAmount:0},
    {...valid, slug:'closed', status:'CLOSED'}, {...valid, slug:'human-only', agentAccess:'HUMAN_ONLY'}]);
  assert.equal(WORKERS, 100);
  assert.equal(r.slots.length, WORKERS);
  assert.equal(r.slots.filter(s => s.state !== 'idle').length, 4);
  assert.equal(r.leads.length, 1);
  assert.equal(r.leads[0].reward, 250);
  assert.equal(scout(Array.from({length:200},(_,n)=>({...valid,slug:'listing-'+n}))).leads.length, 100);
});
test('missing fields, deadlines, and workflow commands never become trusted output', () => {
  const r = scout([{...valid, title:'::warning:: hello\n<script>'}, {...valid, slug:'past-due', deadline:'2000-01-01'}]);
  assert.equal(r.leads.length, 1);
  assert.doesNotMatch(r.leads[0].title, /[<:\n]/);
  assert.throws(() => scout({error:'unexpected'}), /listing array/);
});


const baseline = Date.parse('2026-12-04T00:00:00Z');
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rise-scout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const checkpointPath = join(dir, 'checkpoint');
  const run = (fetchImpl, options = {}) => runScout({
    fetchImpl, checkpointPath, now: () => baseline, wait: async () => {}, ...options,
  });
  return { checkpointPath, run };
}

test('bounded retry recovers a transient read and writes a normalized checkpoint', async t => {
  const { checkpointPath, run } = await fixture(t);
  const calls = [];
  const waits = [];
  const result = await run(async (url, options) => {
    calls.push(url);
    assert.equal(options.method ?? 'GET', 'GET');
    return calls.length < 3 ? new Response('', { status: 503 })
      : Response.json({ listings: [{ ...valid, agentAccess: 'AGENT_ONLY', extra: 'omit' }] });
  }, { wait: async delay => waits.push(delay) });
  assert.equal(result.mode, 'live');
  assert.equal(result.saved, true);
  assert.equal(result.attempts, 3);
  assert.deepEqual(waits, [250, 500]);
  const cp = JSON.parse(await readFile(checkpointPath, 'utf8'));
  assert.equal(cp.source, calls[0]);
  assert.equal(cp.observedAt, baseline);
  assert.equal(cp.rows[0].agentAccess, 'AGENT_ONLY');
  assert.equal(cp.rows[0].extra, undefined);
});

test('a feed outage rebuilds the checkpoint view, expires leads, and labels cached evidence stale', async t => {
  const { checkpointPath, run } = await fixture(t);
  const expiring = { ...valid, slug: 'expires', deadline: new Date(baseline + 1000).toISOString() };
  await run(() => Response.json([expiring, valid]));
  const original = await readFile(checkpointPath, 'utf8');
  let requests = 0;
  const result = await run(() => { requests++; throw new TypeError('Disconnected'); },
    { now: () => baseline + 60_000 });
  assert.equal(requests, 3);
  assert.equal(result.mode, 'stale');
  assert.deepEqual(result.results.leads.map(row => row.slug), [valid.slug]);
  assert.equal(result.saved, false);
  assert.equal(await readFile(checkpointPath, 'utf8'), original);
  const report = reportScout(result, baseline + 60_000);
  assert.match(report, /STALE.*1 min ago/);
  assert.match(report, /Live leads verified this run: 0/);
  assert.match(report, /\[stale\] Art direction/);
});

test('invalid data, permanent HTTP errors, and long Retry-After do not spin or replace a checkpoint', async t => {
  const { run } = await fixture(t);
  await run(() => Response.json([valid]));
  for (const response of [
    Response.json({ error: 'unknown' }), Response.json([{ id: valid.slug }]), new Response('{broken'),
    Response.json([{ slug: valid.slug, title: valid.title, status: 'OPEN', isWinnersAnnounced: false }]),
    new Response('', { status: 403 }), new Response('', { status: 429, headers: { 'Retry-After': '120' } }),
  ]) {
    let attempts = 0;
    const result = await run(() => { attempts++; return response; });
    assert.equal(attempts, 1);
    assert.equal(result.mode, 'stale');
    assert.equal(result.saved, false);
    assert.equal(result.results.leads[0].slug, valid.slug);
  }
});

test('corrupt, foreign, future, expired, and changed-schema checkpoints fail closed', async t => {
  const { run, checkpointPath } = await fixture(t);
  await run(() => Response.json([valid]));
  const cp = JSON.parse(await readFile(checkpointPath, 'utf8'));
  for (const content of [
    '{broken', 'null', JSON.stringify({ ...cp, source: 'wrong' }),
    JSON.stringify({ ...cp, observedAt: baseline + 1 }), JSON.stringify({ ...cp, version: 2 }),
    JSON.stringify({ ...cp, observedAt: baseline - 48 * 3600_000 - 1 }),
    JSON.stringify({ ...cp, rows: [{ ...valid, agentAccess: 'HUMAN_ONLY' }] }),
    JSON.stringify({ ...cp, rows: [{ ...valid, rewardAmount: true }] }),
  ]) {
    await writeFile(checkpointPath, content);
    const result = await run(() => new Response('', { status: 403 }));
    assert.equal(result.mode, 'unavailable');
    assert.equal(result.results.leads.length, 0);
  }
});

test('an empty live response replaces older leads and a storage failure preserves live results', async t => {
  const { run, checkpointPath } = await fixture(t);
  await run(() => Response.json([valid]));
  const empty = await run(() => Response.json([]));
  assert.equal(empty.mode, 'live');
  const cached = await run(() => new Response('', { status: 404 }));
  assert.equal(cached.mode, 'stale');
  assert.equal(cached.results.leads.length, 0);

  const result = await run(() => Response.json([valid]), { checkpointPath: join(checkpointPath, 'missing-dir') });
  assert.equal(result.mode, 'live');
  assert.equal(result.saved, false);
  assert.equal(result.results.leads.length, 1);
});
