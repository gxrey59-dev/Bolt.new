import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forecast, load, save, tick } from '../scripts/god-mutant-runtime.mjs';

test('forecast requires five finite observations and projects a linear trend', () => {
  assert.equal(forecast([1, 2, 3, 4]), null);
  assert.equal(forecast([1, 2, 3, 4, Number.NaN]), null);
  assert.deepEqual(forecast([1, 2, 3, 4, 5]), {
    estimate: 6,
    rmse: 0,
    samples: 5,
  });
});

test('tick executes at most four unique zero-cost queued jobs with registered handlers', async () => {
  let executions = 0;
  const state = {
    jobs: [
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `job-${i}`, kind: 'scout', status: 'queued', cost: 0, input: { i },
      })),
      { id: 'paid', kind: 'scout', status: 'queued', cost: 1, input: null },
      { id: 'unknown', kind: 'missing', status: 'queued', cost: 0, input: null },
      { id: 'job-0', kind: 'scout', status: 'queued', cost: 0, input: null },
    ],
    history: [],
  };
  const result = await tick(state, {
    scout: async input => {
      executions += 1;
      return { observed: input.i };
    },
  }, async () => {});

  assert.equal(executions, 4);
  assert.equal(result.jobs.filter(job => job.status === 'done').length, 4);
  assert.equal(result.jobs.find(job => job.id === 'job-4').status, 'queued');
  assert.equal(result.jobs.find(job => job.id === 'paid').status, 'queued');
  assert.equal(result.jobs.find(job => job.id === 'unknown').status, 'queued');
  assert.equal(state.jobs[0].status, 'queued', 'tick must not mutate caller state');
});

test('failed worker is persisted as failed and later jobs are not dispatched', async () => {
  let persisted = 0;
  let laterRuns = 0;
  const state = {
    jobs: [
      { id: 'bad', kind: 'scout', status: 'queued', cost: 0, input: null },
      { id: 'later', kind: 'scout', status: 'queued', cost: 0, input: null },
    ],
    history: [],
  };
  const result = await tick(state, {
    scout: async input => {
      if (input === null) throw new Error('source unavailable');
      laterRuns += 1;
      return {};
    },
  }, async () => { persisted += 1; });

  assert.equal(result.jobs[0].status, 'failed');
  assert.equal(result.jobs[1].status, 'queued');
  assert.equal(persisted, 1);
  assert.equal(laterRuns, 0);
});

test('checkpoint save/load round-trips state through the atomic file path', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'god-mutant-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'state.json');
  const state = {
    jobs: [{ id: 'scout-1', status: 'done', cost: 0 }],
    history: [{ id: 'scout-1', count: 3 }],
  };

  await save(path, state);
  assert.deepEqual(await load(path), state);
});

// Restored from the original suite: guards from the duplicate-dispatch fix (a69b524).
const queued = (id, extra = {}) => ({ id, kind: 'read', cost: 0, status: 'queued', ...extra });

test('completed IDs never dispatch again', async () => {
  let calls = 0;
  await tick({ jobs: [queued('a', { status: 'done' }), queued('a')] }, { read: async () => ++calls }, async () => {});
  assert.equal(calls, 0);
});

test('non-function handlers and empty job IDs are rejected', async () => {
  const notFunction = await tick({ jobs: [queued('a')] }, { read: true }, async () => {});
  assert.equal(notFunction.jobs[0].status, 'queued');
  const emptyId = await tick({ jobs: [queued('')] }, { read: async () => true }, async () => {});
  assert.equal(emptyId.jobs[0].status, 'queued');
});

test('a failed handler leaves no result behind', async () => {
  const result = await tick({ jobs: [queued('a')] }, { read: async () => { throw Error('failed'); } }, async () => {});
  assert.equal(result.jobs[0].status, 'failed');
  assert.equal(result.jobs[0].result, undefined);
});

test('forecast keeps flat series flat and follows a falling trend', () => {
  assert.deepEqual(forecast([3, 3, 3, 3, 3]), { estimate: 3, rmse: 0, samples: 5 });
  assert.equal(forecast([5, 4, 3, 2, 1]).estimate, 0);
});
