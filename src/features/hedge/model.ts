export type HedgeBalance = { asset: string; free: number; locked: number };
export type HedgeMark = { asset: string; priceUsd: number; asOf?: string; symbol?: string };
export type HedgePosition = HedgeBalance & {
  quantity: number;
  priceUsd: number | null;
  valueUsd: number | null;
  freeValueUsd: number | null;
  /** Share of the priced subtotal, not of unpriced assets. */
  allocationPct: number | null;
  symbol?: string;
  asOf?: string;
};
export type HedgePortfolio = {
  balanceAvailable: boolean;
  complete: boolean;
  positions: HedgePosition[];
  unpricedAssets: string[];
  /** Gross USD spot valuation of the priced rows, not net equity or P&L. */
  knownValueUsd: number | null;
  totalValueUsd: number | null;
  cashUsd: number | null;
  pricedExposureUsd: number | null;
  eligibleExposureUsd: number | null;
};

const assetCode = /^[A-Z0-9]{1,20}$/;
const boundedAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

/** A malformed or ambiguous account row invalidates the snapshot, not just that row. */
export function normalizeBalances(input: unknown): HedgeBalance[] | null {
  if (!Array.isArray(input) || input.length > 1000) return null;
  const result: HedgeBalance[] = [];
  const seen = new Set<string>();
  for (const row of input) {
    if (!row || typeof row !== 'object') return null;
    const { asset, free, locked } = row as Record<string, unknown>;
    if (typeof asset !== 'string' || !assetCode.test(asset) || seen.has(asset) ||
        !boundedAmount(free) || !boundedAmount(locked) || !boundedAmount(free + locked)) return null;
    seen.add(asset);
    if (free > 0 || locked > 0) result.push({ asset, free: free || 0, locked: locked || 0 });
  }
  return result;
}

function portfolioUnavailable(): HedgePortfolio {
  return { balanceAvailable: false, complete: false, positions: [], unpricedAssets: [], knownValueUsd: null,
    totalValueUsd: null, cashUsd: null, pricedExposureUsd: null, eligibleExposureUsd: null };
}

export function summarizePortfolio(balances: readonly HedgeBalance[] | null, marks: readonly HedgeMark[]): HedgePortfolio {
  const normalized = normalizeBalances(balances);
  if (!normalized) return portfolioUnavailable();

  const byAsset = new Map<string, HedgeMark>();
  const ambiguous = new Set<string>();
  for (const mark of marks) {
    if (!mark || !assetCode.test(mark.asset) || mark.asset === 'USD' || !boundedAmount(mark.priceUsd) || mark.priceUsd <= 0) continue;
    if (byAsset.has(mark.asset)) ambiguous.add(mark.asset);
    byAsset.set(mark.asset, mark);
  }

  const positions = normalized.map((balance): HedgePosition => {
    const { asset, free, locked } = balance;
    const quantity = free + locked;
    const mark = asset === 'USD' ? null : ambiguous.has(asset) ? null : byAsset.get(asset);
    const price = asset === 'USD' ? 1 : mark?.priceUsd;
    const gross = price === undefined ? null : quantity * price;
    const valueUsd = gross !== null && gross > 0 && boundedAmount(gross) ? gross : null;
    return {
      ...balance, quantity, priceUsd: valueUsd === null ? null : price ?? null, valueUsd,
      freeValueUsd: valueUsd === null ? null : price! * free, allocationPct: null,
      symbol: valueUsd === null ? undefined : mark?.symbol,
      asOf: valueUsd === null ? undefined : mark?.asOf,
    };
  }).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1) || a.asset.localeCompare(b.asset));

  const unpricedAssets = positions.filter(p => p.valueUsd === null).map(p => p.asset);
  const subtotal = positions.reduce((n, p) => n + (p.valueUsd ?? 0), 0);
  const knownValueUsd = boundedAmount(subtotal) && (positions.length === 0 || positions.length !== unpricedAssets.length) ? subtotal : null;
  const complete = knownValueUsd !== null && !unpricedAssets.length;
  if (knownValueUsd !== null && knownValueUsd > 0) {
    for (const p of positions) p.allocationPct = p.valueUsd === null ? null : 100 * (p.valueUsd / knownValueUsd);
  }

  const cashUsd = positions.find(p => p.asset === 'USD')?.valueUsd ?? 0;
  const marked = positions.filter(p => p.asset !== 'USD' && p.valueUsd !== null);
  // A separate risky subtotal avoids loss of precision when small holdings sit next to large USD cash balances.
  const pricedExposure = marked.reduce((n, p) => n + (p.valueUsd ?? 0), 0);
  const eligibleExposure = marked.reduce((n, p) => n + (p.freeValueUsd ?? 0), 0);
  return {
    balanceAvailable: true, complete, positions, unpricedAssets, knownValueUsd,
    totalValueUsd: complete ? knownValueUsd : null, cashUsd,
    pricedExposureUsd: boundedAmount(pricedExposure) ? pricedExposure : null,
    eligibleExposureUsd: boundedAmount(eligibleExposure) ? eligibleExposure : null,
  };
}

export const hedgeLimits = { reductionPct: [0, 100], shockPct: [-100, 100], costBps: [0, 1000] } as const;
export type HedgeScenarioInput = { reductionPct: number; shockPct: number; costBps?: number };
export type HedgeScenario = {
  ok: true;
  partial: boolean;
  reductionPct: number;
  shockPct: number;
  costBps: number;
  convertedUsd: number;
  conversionCostUsd: number;
  remainingExposureUsd: number;
  baselinePnlUsd: number;
  proposalPnlUsd: number;
  baselineValueUsd: number;
  proposalValueUsd: number;
  differenceUsd: number;
} | {
  ok: false;
  code: 'invalid_parameters' | 'balance_unavailable' | 'no_priced_exposure' | 'out_of_range';
  reason: string;
};
const inRange = (n: number, [min, max]: readonly [number, number]) => Number.isFinite(n) && n >= min && n <= max;

/** Estimate a USD cash transfer of free exposure only, then apply one user-specified shock to marked noncash holdings. */
export function runHedgeScenario(portfolio: HedgePortfolio, input: HedgeScenarioInput): HedgeScenario {
  const { reductionPct, shockPct, costBps = 0 } = input;
  if (!inRange(reductionPct, hedgeLimits.reductionPct) || !inRange(shockPct, hedgeLimits.shockPct) ||
      !inRange(costBps, hedgeLimits.costBps) || !Number.isInteger(costBps)) {
    return { ok: false, code: 'invalid_parameters', reason: 'Use 0–100% reduction, a −100% to +100% shock, and whole conversion costs of 0–1,000 bps.' };
  }
  if (!portfolio.balanceAvailable) return { ok: false, code: 'balance_unavailable', reason: 'Exchange balances are unavailable.' };
  if (portfolio.pricedExposureUsd === 0) return { ok: false, code: 'no_priced_exposure', reason: 'There is no priced non-USD exposure to model.' };
  const { knownValueUsd, pricedExposureUsd, eligibleExposureUsd } = portfolio;
  if (knownValueUsd === null || pricedExposureUsd === null || eligibleExposureUsd === null) {
    return { ok: false, code: 'out_of_range', reason: 'Exposure exceeds the supported calculation range.' };
  }
  const convertedUsd = eligibleExposureUsd * (reductionPct / 100) || 0;
  const conversionCostUsd = convertedUsd * (costBps / 10_000) || 0;
  const remainingExposureUsd = Math.max(0, pricedExposureUsd - convertedUsd);
  const baselinePnlUsd = pricedExposureUsd * (shockPct / 100) || 0;
  const proposalPnlUsd = remainingExposureUsd * (shockPct / 100) - conversionCostUsd || 0;
  const baselineValueUsd = knownValueUsd + baselinePnlUsd || 0;
  const proposalValueUsd = knownValueUsd + proposalPnlUsd || 0;
  if (!boundedAmount(baselineValueUsd) || !boundedAmount(proposalValueUsd)) {
    return { ok: false, code: 'out_of_range', reason: 'This shock produces a value outside the supported calculation range.' };
  }
  const differenceUsd = -convertedUsd * (shockPct / 100) - conversionCostUsd || 0;
  return { ok: true, partial: !portfolio.complete, reductionPct, shockPct, costBps, convertedUsd, conversionCostUsd,
    remainingExposureUsd, baselinePnlUsd, proposalPnlUsd, baselineValueUsd, proposalValueUsd, differenceUsd };
}
