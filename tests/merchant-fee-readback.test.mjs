import test from 'node:test';
import assert from 'node:assert/strict';
import { feeAtMinimumStake, publishedAtomic } from '../src/features/master/merchantFee.ts';

test('confirmed manifest floor binds at the published minimum, then percentage can exceed it', () => {
  assert.equal(feeAtMinimumStake({ minimumStakeAtomic: '440000', feeFloorAtomic: '20000' }, 250), 20000n);
  assert.equal(feeAtMinimumStake({ minimumStakeAtomic: '900000', feeFloorAtomic: '20000' }, 250), 22500n);
  assert.equal(feeAtMinimumStake({ minimumStakeAtomic: '329', feeFloorAtomic: null }, 250), 8n);
});

test('missing and invalid readings stay unknown rather than creating a floor or throwing', () => {
  assert.equal(publishedAtomic('0'), 0n);
  for (const raw of ['#', '-1', '0.02', '1234567890123456', 20000, null]) assert.equal(publishedAtomic(raw), null);
  assert.equal(feeAtMinimumStake({ minimumStakeAtomic: '440000', feeFloorAtomic: 'bad' }, 250), null);
  assert.equal(feeAtMinimumStake({ minimumStakeAtomic: 'bad', feeFloorAtomic: '20000' }, 250), null);
  for (const bps of [NaN, -1, 10001, 2.5]) assert.equal(feeAtMinimumStake({ minimumStakeAtomic: '1' }, bps), null);
});
