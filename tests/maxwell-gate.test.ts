import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMaxwell, MAXWELL_FRAMES, MAXWELL_POLICY } from '../src/features/hedgePowers/maxwell.ts';
import { verifyMaxwellFixture } from '../src/features/hedgePowers/maxwellAudit.ts';
import { parseGateFrame } from '../src/features/hedgePowers/maxwellJson.ts';
import { assessMaxwellReadiness } from '../src/features/hedgePowers/maxwellReadiness.ts';
import type { VerifiedHedgeMarket } from '../src/features/hedgePowers/market.ts';

test('the original nine frames reproduce the pinned Python SHA-256 chain, including every metric, reason and input', async () => {
  const output = await verifyMaxwellFixture();
  assert.equal(output.verified, true);
  assert.equal(output.tip, '45b001a7c07272ccd89f874ef61b05797413df79fcf88f243f82ce6531a35566');
  assert.deepEqual(output.counts, { ALLOW: 1, VETO: 7, UNWIND_ONLY: 1 });
  assert.equal((await verifyMaxwellFixture(MAXWELL_FRAMES.slice(1))).verified, false);
  const changed = structuredClone(MAXWELL_FRAMES);
  changed[0].snapshot.cash_cents++;
  assert.equal((await verifyMaxwellFixture(changed)).verified, false);
});
test('reserves all fees and buy ceilings independently of settled sale proceeds', () => {
  const input = structuredClone(MAXWELL_FRAMES[5]);
  input.pending.push({ symbol: 'LIQ', delta_units: -10 });
  const result = evaluateMaxwell(input, MAXWELL_POLICY, 'CLIENT_REPLAY');
  assert.equal(result.origin, 'CLIENT_REPLAY');
  assert.equal(result.action, 'VETO');
  assert.equal(result.projected?.cash_floor_cents, 1758n);
});
test('an unwind cannot worsen a named scenario even when the worst loss is unchanged', () => {
  const input = structuredClone(MAXWELL_FRAMES[6]);
  input.snapshot.positions.THIN = 10;
  const policy = structuredClone(MAXWELL_POLICY);
  policy.scenarios.thin_market_drop.LIQ = 300;
  assert.deepEqual(evaluateMaxwell(input, policy).reasons, ['unwind_worsens_specific_stress_scenario']);
  input.proposal.legs[0].delta_units = 1;
  assert.deepEqual(evaluateMaxwell(input, policy).reasons, ['unwind_must_only_sell_existing_positions']);
});
test('validates symbols, policies, reconciliation, timestamp microseconds and bounded order count', () => {
  const input = structuredClone(MAXWELL_FRAMES[0]);
  input.snapshot.reconciled = false;
  assert.deepEqual(evaluateMaxwell(input).reasons, ['snapshot_not_reconciled']);
  input.snapshot.reconciled = true;
  input.as_of = '2026-01-05T15:00:31.000001Z';
  assert.deepEqual(evaluateMaxwell(input).reasons, ['snapshot_stale']);
  input.snapshot.observed_at = '2026-01-05T15:00:31.000002Z';
  assert.deepEqual(evaluateMaxwell(input).reasons, ['snapshot_from_future']);
  input.snapshot.observed_at = input.as_of;
  input.pending = Array(8).fill({ symbol: 'LIQ', delta_units: 1 });
  assert.equal(evaluateMaxwell(input).action, 'VETO');
  input.pending = [];
  const policy = structuredClone(MAXWELL_POLICY);
  policy.scenarios.broad_drop.LIQ = 0;
  policy.scenarios.thin_market_drop.LIQ = 0;
  assert.throws(() => evaluateMaxwell(input, policy), /downside/);
  input.as_of = '2026-02-31T09:00:00Z';
  assert.equal(evaluateMaxwell(input).projected, null);
});
test('numeric products exceeding native safe integers stay exact before classification', () => {
  const input = structuredClone(MAXWELL_FRAMES[0]);
  input.snapshot.positions.LIQ = 999_999_999_999;
  input.snapshot.market.LIQ.mark_cents = 999_999_999_999;
  input.snapshot.market.LIQ.buy_ceiling_cents = 999_999_999_999;
  const r = evaluateMaxwell(input);
  assert.equal(r.action, 'VETO');
  assert.equal(r.baseline?.gross_exposure_cents, 999_999_999_999n ** 2n);
});
test('custom JSON rejects duplicate keys, invalid numeric syntax, oversized input and malformed objects', () => {
  assert.deepEqual(evaluateMaxwell(parseGateFrame(JSON.stringify(MAXWELL_FRAMES[0]))), evaluateMaxwell(MAXWELL_FRAMES[0]));
  for (const text of ['{"a":1,"a":2}', '{"a":1e2}', '{"a":1.0}', '[1,]', '1 2', 'x'.repeat(131073), '[ '.repeat(40) + ']'.repeat(40)]) {
    assert.throws(() => parseGateFrame(text));
  }
  assert.equal(evaluateMaxwell(parseGateFrame('{"__proto__":false}')).action, 'VETO');
});
test('readiness stays held on public data, exposing the non-playing shield only inside the original clock limit', () => {
  const t = Date.UTC(2026, 0, 5, 15);
  const input = { state: 'verified', source: 'public', sources: ['BTC', 'ETH'], observedAt: new Date(t).toISOString(),
    fetchedAt: new Date(t + 10).toISOString() } as VerifiedHedgeMarket;
  for (const delta of [0, 30000]) {
    const r = assessMaxwellReadiness(input, t + delta);
    assert.equal(r.action, 'VETO');
    assert.equal(r.shield?.id, 'shield');
    assert.equal(r.shield?.observedAt, input.observedAt);
    assert(r.reasons.some(s => s.includes('reconciled portfolio')));
    assert(r.reasons.some(s => s.includes('LIQ and THIN')));
  }
  for (const delta of [-1, 30001]) assert.equal(assessMaxwellReadiness(input, t + delta).shield, null);
  const noFeed = { state: 'unavailable' as const, source: 'public', fetchedAt: input.fetchedAt, reason: 'No verified source' };
  assert.equal(assessMaxwellReadiness(noFeed, t).shield, null);
});
