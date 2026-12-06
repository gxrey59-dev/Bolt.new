import test from 'node:test';
import assert from 'node:assert/strict';
import { combineTeamReadings } from '../src/features/xmen/team.ts';
import type { PowerResult } from '../src/features/xmen/types.ts';

test('a team combines actual distinct observations and preserves the oldest required timestamp', () => {
  const read: PowerResult = { id: 'sense', state: 'verified', summary: 'observed', details: [], sources: ['feed'], signal: 12, observedAt: '2026-12-04T09:00:00.000Z' };
  const next: PowerResult = { ...read, id: 'focus', signal: 32, observedAt: '2026-12-04T09:03:00.000Z' };
  const result = combineTeamReadings(['sense', 'focus'], [read, next], 'focus');
  assert.equal(result.signal, 44);
  assert.equal(result.observedAt, read.observedAt);
  assert.equal(result.id, 'focus');
  assert.equal(combineTeamReadings(['sense', 'focus'], [read], 'focus').signal, null);
  assert.equal(combineTeamReadings(['sense', 'focus'], [read, { ...next, state: 'stale' }], 'focus').signal, null);
});
