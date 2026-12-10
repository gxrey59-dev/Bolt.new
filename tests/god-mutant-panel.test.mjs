import test from 'node:test';
import assert from 'node:assert/strict';
import { describeWorker, parseWorkerStatus } from '../src/features/hedge/godMutant.ts';

const lead = { slug: 'alpha', title: 'Alpha bounty', token: 'USDC', reward: 500, deadline: '2026-12-20T00:00:00.000Z' };
const payload = (extra = {}) => ({ ok: true, latest: { id: 'scout-1', status: 'done', attempts: 1, error: null, updatedAt: 'x' }, leads: [lead], samples: 6, forecast: { estimate: 2.44, rmse: 0.81, samples: 6 }, ...extra });

test('status payloads are validated before display', () => {
  assert.equal(parseWorkerStatus(null), null);
  assert.equal(parseWorkerStatus({ ...payload(), ok: false }), null);
  assert.equal(parseWorkerStatus(payload({ latest: { id: 'scout-1', status: 'exploded', attempts: 1 } })), null);
  const parsed = parseWorkerStatus(payload({ leads: [lead, { slug: 'bad', reward: 'lots' }], forecast: { estimate: NaN, rmse: 1, samples: 6 } }));
  assert.deepEqual(parsed.leads, [lead]);
  assert.equal(parsed.forecast, null);
});

test('worker descriptions never overstate evidence', () => {
  assert.equal(describeWorker(parseWorkerStatus(payload({ latest: null, leads: [], samples: 0, forecast: null }))), 'Legion worker has not run yet.');
  assert.equal(describeWorker(parseWorkerStatus(payload())), 'Legion worker scout-1: done. Next-scan lead estimate 2.4 ± 0.8 from 6 scans.');
  assert.equal(describeWorker(parseWorkerStatus(payload({ samples: 3, forecast: null }))), 'Legion worker scout-1: done. 3 live scans recorded; a trend needs 5.');
  assert.equal(describeWorker(parseWorkerStatus(payload({ latest: { id: 'scout-2', status: 'failed', attempts: 2, error: 'Live source unavailable', updatedAt: 'x' } }))),
    'Legion worker scout-2: failed (attempt 2 of 3) — Live source unavailable');
  assert.match(describeWorker(parseWorkerStatus(payload({ forecast: { estimate: -0.6, rmse: 0.2, samples: 6 } }))), /estimate 0\.0 ±/);
});

import { describeRevenue, nextActions } from '../src/features/hedge/godMutant.ts';

const ops = { health: 'healthy', lastRunAt: '2026-12-10T16:00:00Z', jobs: { done: 3, failed: 0, recovered: 0, windowHours: 2 },
  opportunities: { found: 2, approved: 1 }, verifiedRevenue: {}, operatingCost: '$0 — public feed, no paid APIs or services' };
const opp = { id: '11111111-1111-4111-8111-111111111111', url: 'https://superteam.fun/earn/listing/poster', title: 'Poster design', sponsor: 'X',
  reward: 500, token: 'USDC', deadline: '2026-12-20T00:00:00Z', submissions: 10, fitLabel: 'visual design', score: 34.7, status: 'found', submissionUrl: null };

test('ops metrics and opportunities are validated; bad revenue never displays', () => {
  const parsed = parseWorkerStatus(payload({ ops: { ...ops, verifiedRevenue: { USDC: 120, 'bad token': 5, SOL: -1 } }, opportunities: [opp, { ...opp, id: 'x', url: 'http://insecure' }, { ...opp, status: 'paid' }] }));
  assert.deepEqual(parsed.ops.verifiedRevenue, { USDC: 120 });
  assert.deepEqual(parsed.opportunities.map(o => o.title), ['Poster design']);
  assert.equal(parseWorkerStatus(payload({ ops: { ...ops, health: 'great' } })).ops, null);
  assert.equal(parseWorkerStatus(payload({ ops: { ...ops, jobs: { ...ops.jobs, done: -1 } } })).ops, null);
});

test('each opportunity stage offers only the next human decision, with evidence where money is claimed', () => {
  assert.deepEqual(nextActions('found').map(a => a.status), ['approved', 'skipped']);
  assert.deepEqual(nextActions('approved').map(a => [a.status, a.needs ?? null]), [['submitted', 'url'], ['skipped', null]]);
  assert.deepEqual(nextActions('accepted'), [{ status: 'paid', label: 'Record payment', needs: 'payment' }]);
  assert.equal(describeRevenue({}), '0 — nothing verified paid yet');
  assert.equal(describeRevenue({ USDC: 1250 }), '1,250 USDC');
});
