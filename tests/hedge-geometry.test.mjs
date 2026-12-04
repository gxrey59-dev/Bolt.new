import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryPowers } from '../src/features/hedgePowers/geometry.ts';
import { summarizePortfolio } from '../src/features/hedge/model.ts';

const ctx = {
  portfolio: summarizePortfolio(
    [{ asset: 'BTC', free: 1, locked: 0 }, { asset: 'ETH', free: 2, locked: 0 }],
    [{ asset: 'BTC', priceUsd: 50 }, { asset: 'ETH', priceUsd: 25 }],
  ),
  scenario: { reductionPct: 20, shockPct: -10, costBps: 100 },
  market: {
    statistics: { btcVariance: .0004, ethVariance: .0001, covariance: 0 },
    bars: [8, 9, 10, 11].map(x => ({ btc: { close: x }, eth: { close: 1 } })),
    returns: [{ btc: 0, eth: 0 }, { btc: -.01, eth: -.02 }, { btc: .01, eth: -.03 }, { btc: -.01, eth: .02 }],
  },
};
const evaluate = (id, state = ctx) => geometryPowers.find(p => p.id === 'geometry-' + id).evaluate(state);

test('geometry catalog publishes all 12 sourced modes and repeatable integer arena evidence', () => {
  assert.equal(new Set(geometryPowers.map(p => p.id)).size, 12);
  const before = structuredClone(ctx);
  for (const power of geometryPowers) {
    const result = power.evaluate(ctx);
    assert.match(power.source, /^https:/);
    assert.ok(Number.isSafeInteger(result.signal) && result.signal >= 0);
    assert.deepEqual(power.evaluate(ctx), result);
  }
  assert.deepEqual(ctx, before);
});

test('golden weights, exact Fibonacci lookbacks, and joint loss overlap use their observed denominators', () => {
  const w = 2 / (1 + Math.sqrt(5));
  const volatility = Math.sqrt(.0004 * w ** 2 + .0001 * (1 - w) ** 2);
  assert.equal(evaluate('golden-section').value, (volatility * 100).toFixed(3) + '%');
  assert.equal(evaluate('fibonacci').value, '5.000%');
  assert.equal(evaluate('vesica').value, '33.333%');
  assert.equal(evaluate('vesica', { ...ctx, market: { ...ctx.market, returns: [{ btc: 0, eth: .01 }] } }).signal, null);
});

test('lattice nodes, all graph edges and the two directional ladders use cash-adjusted P&L', () => {
  assert.equal(evaluate('seed').value, '-$1.00');
  assert.equal(evaluate('sri-yantra').value, '-$5.00');
  assert.match(evaluate('sri-yantra').detail, /\$4\.80/);
  assert.match(evaluate('flower').detail, /19 equally weighted/);
  assert.match(evaluate('metatron').detail, /78 pairs/);
  const cash = { ...ctx, scenario: { reductionPct: 100, shockPct: 10, costBps: 100 } };
  assert.equal(evaluate('metatron', cash).value, '$0.00');
  assert.equal(evaluate('flower', cash).value, '$1.00');
});

test('regular solids stress distinct normalized directions at their correct vertex counts', () => {
  const expected = { tetrahedron: 4, cube: 8, octahedron: 6, dodecahedron: 20, icosahedron: 12 };
  for (const [solid, vertices] of Object.entries(expected)) {
    assert.match(evaluate(solid).detail, new RegExp(vertices + ' unit-radius vertices'));
  }
  assert.equal(evaluate('octahedron').value, '-$8.20');
  assert.notEqual(evaluate('tetrahedron').value, evaluate('cube').value);
  const invalid = { ...ctx, scenario: { reductionPct: 102, shockPct: -10 } };
  assert.equal(evaluate('cube', invalid).signal, null);
});
