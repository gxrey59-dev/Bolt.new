import test from 'node:test';
import assert from 'node:assert/strict';
import { scoutRecovery } from './scoutRecovery.ts';

test('an hourly scout becomes stale after two hours or when its readback fails', () => {
  const stamp = '2026-12-04T10:00:00Z';
  const now = Date.parse(stamp);
  assert.equal(scoutRecovery('complete', stamp, false, now).current, true);
  assert.equal(scoutRecovery('complete', stamp, true, now).current, false);
  assert.equal(scoutRecovery('complete', stamp, false, now + 7_200_001).current, false);
  assert.equal(scoutRecovery('complete', stamp, false, now - 60_000).current, false);
  for (const date of [null, 'invalid']) assert.equal(scoutRecovery('complete', date, false, now).current, false);
});

test('previous successes remain historical during a retry or a new provider check', () => {
  for (const outcome of ['queued', 'retry', 'scheduled', null] as const) {
    assert.equal(scoutRecovery(outcome, new Date().toISOString(), false).current, false);
  }
});
