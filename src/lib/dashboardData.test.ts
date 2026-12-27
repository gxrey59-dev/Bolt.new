import test from 'node:test';
import assert from 'node:assert/strict';
import { MALFORMED_DASHBOARD, parseDashboardData } from './dashboardData.ts';

const good = { factions: [], signals: [], sweeps: [], breakers: [], sentiment: null, audit: [] };

test('a complete dashboard body is accepted and a missing sentiment becomes null', () => {
  assert.deepEqual(parseDashboardData(good), good);
  const withoutSentiment: Record<string, unknown> = { ...good };
  delete withoutSentiment.sentiment;
  assert.equal(parseDashboardData(withoutSentiment).sentiment, null);
  assert.deepEqual(parseDashboardData({ ...good, sentiment: { score: 1 } }).sentiment, { score: 1 });
});

test('partial, error-shaped and non-object bodies are rejected instead of reaching state', () => {
  for (const key of ['factions', 'signals', 'sweeps', 'breakers', 'audit']) {
    const partial: Record<string, unknown> = { ...good };
    delete partial[key];
    assert.throws(() => parseDashboardData(partial), { message: MALFORMED_DASHBOARD }, `missing ${key}`);
    assert.throws(() => parseDashboardData({ ...good, [key]: null }), { message: MALFORMED_DASHBOARD }, `null ${key}`);
    assert.throws(() => parseDashboardData({ ...good, [key]: {} }), { message: MALFORMED_DASHBOARD }, `object ${key}`);
  }
  for (const body of [{}, { error: 'upstream failed' }, null, undefined, 'ok', 42, [], [good]]) {
    assert.throws(() => parseDashboardData(body), { message: MALFORMED_DASHBOARD }, JSON.stringify(body));
  }
  assert.throws(() => parseDashboardData({ ...good, sentiment: 'bullish' }), { message: MALFORMED_DASHBOARD });
  assert.throws(() => parseDashboardData({ ...good, sentiment: [] }), { message: MALFORMED_DASHBOARD });
});
