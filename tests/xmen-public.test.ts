import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePublicRead, publicPowerLabels } from '../src/features/xmen/publicOperations.ts';
import type { PowerId } from '../src/features/xmen/types.ts';

const receipt = { scope: 'all_recorded_verified_merchant_receipts', network: 'eip155:8453', asset: 'USDC', assetDecimals: 6,
  verifiedCalls: 3, uniqueBuyerWallets: 2, repeatBuyerWallets: 1, grossUsdcAtomic: '900719925474099310000' };
const manifest = { verifiedJobs: { version: 'rise-verified-job/v1', chainId: 8453, assetDecimals: 6,
  asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', admission: 'closed', minimumStakeAtomic: '440000' },
  links: { reputation: 'https://example.test/functions/v1/agent-merchant/reputation' } };

test('all public powers evaluate actual public projections and preserve amount precision', async () => {
  for (const id of Object.keys(publicPowerLabels) as PowerId[]) {
    const result = await evaluatePublicRead(id, async endpoint => endpoint === 'manifest' ? manifest : receipt);
    assert.equal(result.state, 'verified', id);
    assert.ok(result.sources.length && result.observedAt);
    assert.ok((result.signal ?? -1) >= 0);
    if (id === 'charge') assert.match(result.summary, /900719925474099\.310000/);
    if (id === 'shield') assert.equal(result.signal, 0);
  }
});
test('bad networks, missing counterpart and unreadable public data cannot mint a verified result', async () => {
  const wrong = await evaluatePublicRead('sense', async () => ({ ...receipt, network: 'other' }));
  assert.equal(wrong.state, 'unavailable');
  const incomplete = await evaluatePublicRead('link', async ep => ep === 'reputation' ? receipt : null);
  assert.equal(incomplete.signal, null);
  const fallback = await evaluatePublicRead('adapt', async ep => ep === 'reputation' ? receipt : null);
  assert.deepEqual(fallback.sources, ['Public merchant reputation']);
  assert.equal(fallback.state, 'verified');
  for (const id of Object.keys(publicPowerLabels) as PowerId[]) {
    const empty = await evaluatePublicRead(id, async () => { throw Error('offline'); });
    assert.equal(empty.state, 'unavailable');
    assert.equal(empty.signal, null);
  }
});
