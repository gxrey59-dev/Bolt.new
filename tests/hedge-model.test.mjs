import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBalances, runHedgeScenario, summarizePortfolio } from '../src/features/hedge/model.ts';

const balance = (asset, free, locked = 0) => ({ asset, free, locked });
const mark = (asset, priceUsd, symbol = `${asset}USD`) => ({ asset, priceUsd, symbol });

test('validates exchange quantities without silently deleting bad rows or treating duplicates as extra holdings', () => {
  assert.deepEqual(normalizeBalances([balance('BTC', .01, .02), balance('USD', 0), balance('ETH', 0, .3)]),
    [balance('BTC', .01, .02), balance('ETH', 0, .3)]);
  for (const rows of [null, {}, [null], [balance('BTC', '2')], [balance('BTC', -1)], [balance('btc', 1)],
    [balance('BTC', NaN)], [balance('BTC', Infinity)], [balance('USD', Number.MAX_SAFE_INTEGER, 1)],
    [balance('USD', 0), balance('USD', 1)]]) {
    assert.equal(normalizeBalances(rows), null);
  }
});

test('uses actual USD denominations and confirmed USD quote marks, never a stablecoin face value', () => {
  const recap = summarizePortfolio([balance('USD', 100), balance('BTC', 1, 1), balance('USDC', 100)],
    [mark('USD', 2), mark('BTC', 100), mark('USDC', .97)]);
  assert.equal(recap.complete, true);
  assert.equal(recap.cashUsd, 100);
  assert.equal(recap.totalValueUsd, 397);
  assert.equal(recap.pricedExposureUsd, 297);
  assert.equal(recap.eligibleExposureUsd, 197);
  assert.equal(recap.positions.find(row => row.asset === 'USDC').valueUsd, 97);
  assert.equal(recap.positions.find(row => row.asset === 'USD').priceUsd, 1);
  assert.equal(recap.positions.find(row => row.asset === 'BTC').allocationPct, 100 * (200 / 397));
});

test('partial exposure keeps unpriced quantities visible and withholds the total and their allocation', () => {
  const recap = summarizePortfolio([balance('USD', 10), balance('USDT', 5), balance('BTC', 1), balance('SOL', 2)],
    [mark('BTC', 100), mark('BTC', 101), mark('SOL', -5), mark('SOL', Infinity)]);
  assert.equal(recap.balanceAvailable, true);
  assert.equal(recap.complete, false);
  assert.equal(recap.totalValueUsd, null);
  assert.equal(recap.knownValueUsd, 10);
  assert.deepEqual(recap.unpricedAssets, ['BTC', 'SOL', 'USDT']);
  for (const position of recap.positions.filter(row => row.asset !== 'USD')) {
    assert.equal(position.priceUsd, null);
    assert.equal(position.valueUsd, null);
    assert.equal(position.allocationPct, null);
    assert.ok(position.quantity > 0);
  }
  assert.equal(summarizePortfolio([balance('USDT', 25)], []).knownValueUsd, null);
});

test('an empty account is a known zero, not an unavailable or unpriced account', () => {
  const empty = summarizePortfolio([], []);
  assert.equal(empty.complete, true);
  assert.equal(empty.totalValueUsd, 0);
  const offline = summarizePortfolio(null, []);
  assert.equal(offline.balanceAvailable, false);
  assert.equal(offline.knownValueUsd, null);
  assert.equal(offline.cashUsd, null);
  assert.equal(runHedgeScenario(offline, { reductionPct: 50, shockPct: -20 }).code, 'balance_unavailable');
  assert.equal(runHedgeScenario(empty, { reductionPct: 50, shockPct: -20 }).code, 'no_priced_exposure');
});

test('the cash what-if includes locked positions in the shock but only converts free priced exposure', () => {
  const partial = summarizePortfolio([balance('USD', 100), balance('BTC', 1.5, .5), balance('USDC', 25)], [mark('BTC', 100)]);
  assert.deepEqual(runHedgeScenario(partial, { reductionPct: 50, shockPct: -20, costBps: 100 }),
    { ok: true, partial: true, reductionPct: 50, shockPct: -20, costBps: 100, convertedUsd: 75,
      conversionCostUsd: .75, remainingExposureUsd: 125, baselinePnlUsd: -40, proposalPnlUsd: -25.75,
      baselineValueUsd: 260, proposalValueUsd: 274.25, differenceUsd: 14.25 });

  const upside = runHedgeScenario(partial, { reductionPct: 50, shockPct: 20, costBps: 100 });
  assert.equal(upside.baselinePnlUsd, 40);
  assert.equal(upside.proposalPnlUsd, 24.25);
  assert.equal(upside.differenceUsd, -15.75);
  const locked = summarizePortfolio([balance('BTC', 0, 1)], [mark('BTC', 100)]);
  const lockedScenario = runHedgeScenario(locked, { reductionPct: 100, shockPct: -100 });
  assert.equal(lockedScenario.convertedUsd, 0);
  assert.equal(lockedScenario.remainingExposureUsd, 100);
  assert.equal(lockedScenario.proposalValueUsd, 0);
  assert.equal(lockedScenario.differenceUsd, 0);
  assert.equal(lockedScenario.costBps, 0);
});

test('rejects invalid and unsupported scenario parameters rather than snapping to a tradable number', () => {
  const portfolio = summarizePortfolio([balance('BTC', 1)], [mark('BTC', 100)]);
  for (const parameters of [{ reductionPct: -1, shockPct: 30 }, { reductionPct: 101, shockPct: -10 },
    { reductionPct: 50, shockPct: -101 }, { reductionPct: 25, shockPct: 101 },
    { reductionPct: Infinity, shockPct: 10 }, { reductionPct: 0, shockPct: NaN },
    { reductionPct: 100, shockPct: 10, costBps: -10 }, { reductionPct: 50, shockPct: 0, costBps: 1.5 },
    { reductionPct: 50, shockPct: 0, costBps: 1001 }]) {
    assert.equal(runHedgeScenario(portfolio, parameters).code, 'invalid_parameters');
  }
  const huge = summarizePortfolio([balance('BTC', Number.MAX_SAFE_INTEGER)], [mark('BTC', 1)]);
  assert.equal(runHedgeScenario(huge, { reductionPct: 0, shockPct: 100 }).code, 'out_of_range');
});
