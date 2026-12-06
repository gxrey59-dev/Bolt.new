type FeeTerms = { minimumStakeAtomic?: string; feeFloorAtomic?: string | null };

export function publishedAtomic(value: unknown): bigint | null {
  return typeof value === 'string' && /^\d{1,15}$/.test(value) ? BigInt(value) : null;
}

export function feeAtMinimumStake(terms: FeeTerms | null, feeBps: number): bigint | null {
  if (!terms || !Number.isSafeInteger(feeBps) || feeBps < 0 || feeBps > 10_000) return null;
  const stake = publishedAtomic(terms.minimumStakeAtomic);
  const floor = publishedAtomic(terms.feeFloorAtomic);
  if (stake === null || (terms.feeFloorAtomic != null && floor === null)) return null;
  const percentage = stake * BigInt(feeBps) / 10_000n;
  return floor !== null && floor > percentage ? floor : percentage;
}
