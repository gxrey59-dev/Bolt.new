import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePower } from './evidence.ts';
import { powerLabels, type PowerId } from './types.ts';

const now = Date.parse('2026-12-04T09:48:00Z');
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const candidate = (slug: string, minutes: number) => ({ slug, title: slug, deadline: iso(minutes) });
const snapshot = () => ({
  pending: false, failures: 0, latestOutcome: 'complete', nextRunAt: iso(45), lastSuccessAt: iso(-15),
  latestEvidence: {
    listingsChecked: 18, reviewCandidates: [candidate('agent-first', 90), candidate('agent-expired', -5)],
    humanReviewCandidates: [candidate('human-first', 60), candidate('human-next', 180)],
    orderLedger: { privateValue: 'ignored-fixture' },
  },
  headlessBridge: {
    source: 'moltjobs', mode: 'discovery_only', submissionsEnabled: false, outcome: 'complete',
    lastCompletedAt: iso(-4), nextRunAt: iso(56),
    report: { checked: 20, notClientBid: 5, invalid: 2, duplicateRows: 1, unfunded: 9, providerFunded: 3 },
  },
});
const ids = Object.keys(powerLabels) as PowerId[];

test('ten operations produce distinct evidence readings from the same fresh readback', () => {
  const expected = { sense: 2, trace: 2, shield: 17, focus: 60, route: 1, link: 660, restore: 2, adapt: 2, charge: 38, phase: 3 };
  const summaries = new Set<string>();
  for (const id of ids) {
    const result = evaluatePower(id, snapshot(), now);
    assert.equal(result.state, 'verified', id);
    assert.equal(result.signal, expected[id], id);
    assert.ok(result.sources.length);
    assert.ok(result.observedAt);
    assert.doesNotMatch(JSON.stringify(result), /ignored-fixture/);
    summaries.add(result.summary);
  }
  assert.equal(summaries.size, 10);
  assert.equal(evaluatePower('link', snapshot(), now).observedAt, iso(-15));
  assert.match(evaluatePower('trace', snapshot(), now).details[0], /human-first.*human review/);
  assert.match(evaluatePower('route', snapshot(), now).summary, /agent review/);
});

test('missing, malformed, future and old sources cannot activate unsupported powers', () => {
  for (const raw of [null, {}, false, [], 'bad']) {
    for (const id of ids) assert.equal(evaluatePower(id, raw, now).signal, null);
  }
  const s = snapshot();
  s.headlessBridge.lastCompletedAt = iso(1);
  s.lastSuccessAt = iso(-121);
  assert.equal(evaluatePower('focus', s, now).state, 'stale');
  assert.equal(evaluatePower('shield', s, now).state, 'unavailable');
  assert.equal(evaluatePower('shield', s, now).observedAt, null);
  for (const id of ids) assert.equal(evaluatePower(id, s, now).signal, null);
  s.lastSuccessAt = iso(-20);
  s.pending = true;
  assert.equal(evaluatePower('phase', s, now).state, 'stale');
  s.pending = false;
  s.failures = 1;
  assert.equal(evaluatePower('phase', s, now).state, 'stale');
});

test('partial outages admit only independent healthy-source operations', () => {
  const s = snapshot();
  s.headlessBridge.outcome = 'retry';
  assert.equal(evaluatePower('link', s, now).state, 'stale');
  assert.equal(evaluatePower('shield', s, now).signal, null);
  assert.equal(evaluatePower('charge', s, now).signal, 18);
  assert.deepEqual(evaluatePower('adapt', s, now).sources, ['Superteam']);
  s.headlessBridge.outcome = 'complete';
  s.headlessBridge.submissionsEnabled = true;
  assert.equal(evaluatePower('shield', s, now).state, 'unavailable');
  s.headlessBridge.submissionsEnabled = false;
  s.headlessBridge.report.unfunded = 8;
  assert.equal(evaluatePower('shield', s, now).state, 'unavailable');
});

test('empty or expired shortlists cannot create a trace or route', () => {
  const s = snapshot();
  s.latestEvidence.reviewCandidates = [];
  s.latestEvidence.humanReviewCandidates = [candidate('already-expired', 0)];
  for (const id of ['trace', 'focus', 'route'] as const) {
    assert.equal(evaluatePower(id, s, now).state, 'unavailable');
  }
  assert.equal(evaluatePower('phase', s, now).signal, 0);
  assert.match(evaluatePower('phase', s, now).summary, /1 have passed/);
  s.latestEvidence.humanReviewCandidates = [];
  assert.equal(evaluatePower('phase', s, now).state, 'verified');
  s.latestEvidence.listingsChecked = 0;
  s.headlessBridge.outcome = 'retry';
  assert.equal(evaluatePower('charge', s, now).signal, 0);
});

test('caps, duplicate slugs and unparseable deadlines invalidate the shortlist alone', () => {
  const s = snapshot();
  s.latestEvidence.humanReviewCandidates = [candidate('agent-first', 20)];
  assert.equal(evaluatePower('trace', s, now).signal, null);
  s.latestEvidence.humanReviewCandidates = [{ slug: 'lead', title: 'Lead', deadline: 'bad' }];
  assert.equal(evaluatePower('route', s, now).signal, null);
  s.latestEvidence.humanReviewCandidates = [candidate('valid-one', 20)];
  s.latestEvidence.listingsChecked = 1;
  assert.equal(evaluatePower('focus', s, now).signal, null);
  assert.equal(evaluatePower('shield', s, now).state, 'verified');
});
