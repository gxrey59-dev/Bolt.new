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
