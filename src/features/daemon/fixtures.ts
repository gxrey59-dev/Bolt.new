import type { DaemonFrame, DaemonState } from '../../../supabase/functions/_shared/daemonMandate';

export const replayTime = '2026-12-04T12:00:10Z';
export const cases = [
  { id: 'allow', label: 'Stronger return per unit of tail risk' },
  { id: 'drawdown', label: 'Deeper drawdown' },
  { id: 'liquidity', label: 'Redemption cash gap' },
  { id: 'override', label: 'Risk-reducing override' },
  { id: 'partial', label: 'Unmatched fills' },
] as const;
export type CaseId = typeof cases[number]['id'];

function state(mask: number, changed: boolean): DaemonState {
  return {
    mask,
    grossCents: changed ? 45_000 : 50_000,
    marginCents: 5_000,
    collateralCents: 30_000,
    lossCapCents: changed ? 3_500 : 4_000,
    lookThrough: true,
    liquidMarks: true,
    covered: true,
    costBps: changed ? 1 : 0,
    returnsBps: Array.from({ length: 80 }, (_, i) => i < 2 ? (changed ? -89 : -100) : (changed ? 18 : 10)),
    stressPaths: {
      market_gap: changed ? [10_000, 9_930, 9_975] : [10_000, 9_850, 9_930],
      funding_squeeze: changed ? [10_000, 9_950, 9_980] : [10_000, 9_910, 9_965],
    },
    liquidity: [0, 1, 2].map(i => ({
      cashCents: 30_000, proceedsCents: i * 5_000,
      marginDueCents: (i + 1) * 1_000, redemptionsDueCents: (i + 1) * 2_000,
    })),
  };
}

/** All marks, scenario paths and liabilities in these cases are synthetic. */
export function replayFrame(id: CaseId): DaemonFrame {
  const baseline = state(0, false);
  const projected = state(1, true);
  const frame: DaemonFrame = {
    requestId: 'demo-' + id,
    origin: 'FIXTURE',
    observedAt: '2026-12-04T12:00:00Z',
    asOf: replayTime,
    reconciled: true,
    strategy: 't_bills',
    mode: id === 'override' ? 'reduce_only' : 'standard',
    navCents: 100_000,
    riskFreeBps: 1,
    scenarioIds: Array.from({ length: 80 }, (_, i) => 'path-' + String(i + 1).padStart(2, '0')),
    pending: [], proposal: [{ instrument: 'UST-BILL-13W', side: 'sell', quantity: 1 }],
    states: [baseline, projected],
  };
  if (id === 'drawdown') projected.stressPaths.market_gap = [10_000, 9_700, 9_950];
  if (id === 'liquidity') projected.liquidity.forEach((row, i) => { row.redemptionsDueCents = 35_000 + i * 2_000; });
  if (id === 'override') projected.returnsBps = projected.returnsBps.map((x, i) => i < 2 ? x : 6);
  if (id === 'partial') {
    frame.proposal.push({ instrument: 'UST-BILL-13W', side: 'buy', quantity: 1 });
    const unpaired = state(2, true);
    unpaired.grossCents = 110_000;
    frame.states = [baseline, projected, unpaired, state(3, true)];
  }
  return frame;
}
