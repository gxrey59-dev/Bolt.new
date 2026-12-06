import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAssetNetwork, canUseAsChainAsset } from '../src/features/hedge/assetNetwork.ts';
import { assessFundReadiness } from '../src/features/hedge/fundReadiness.ts';

test('SEIUSDT is classified as Binance.US spot only, never as a Sei chain asset', () => {
  const classification = classifyAssetNetwork(' seiusdt ');
  assert.equal(classification.symbol, 'SEIUSDT');
  assert.equal(classification.venue, 'Binance.US');
  assert.equal(classification.network, 'exchange_spot');
  assert.equal(classification.chainIntegration, 'unsupported');
  assert.equal(classification.status, 'supported_exchange_symbol');
  assert.equal(canUseAsChainAsset(classification), false);
});

test('unknown symbols do not infer a chain network from a ticker', () => {
  const classification = classifyAssetNetwork('ATOMUSDT');
  assert.equal(classification.network, 'exchange_spot');
  assert.equal(classification.status, 'unknown');
  assert.match(classification.note, /not inferred/i);
});

test('fund readiness remains blocked without live evidence, investor accounting, or custody configuration', () => {
  const report = assessFundReadiness({
    liveMode: false,
    killSwitch: false,
    scannerScheduled: false,
    maxPositionPct: null,
    maxDailyLossPct: null,
    balanceReadback: 'verified',
    escrowReadback: 'unverified',
    investorAccounting: false,
    custodyControls: false,
  });
  assert.equal(report.mode, 'software_pilot');
  assert.equal(report.overall, 'blocked');
  assert.equal(report.items.find(item => item.id === 'execution-controls')?.state, 'blocked');
  assert.equal(report.items.find(item => item.id === 'escrow-evidence')?.state, 'unverified');
  assert.match(report.disclaimer, /not a legal investment fund/i);
});

test('pilot readiness requires execution, reconciliation, and escrow evidence', () => {
  const report = assessFundReadiness({
    liveMode: true,
    killSwitch: false,
    scannerScheduled: true,
    maxPositionPct: 10,
    maxDailyLossPct: 10,
    balanceReadback: 'verified',
    escrowReadback: 'verified',
    investorAccounting: false,
    custodyControls: false,
  });
  assert.equal(report.overall, 'pilot_ready');
  assert.ok(report.items.slice(0, 3).every(item => item.state === 'ready'));
  assert.equal(report.items.find(item => item.id === 'investor-accounting')?.state, 'blocked');
});
