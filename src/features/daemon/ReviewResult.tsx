import { useState } from 'react';
import type { DaemonComparison, DaemonMetrics } from '../../../supabase/functions/_shared/daemonMandate';

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const cents = (n: number) => money.format(n / 100);
const bp = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n) + ' bp';
const reasonText = (reason: string) => reason.replace(/_/g, ' ');

type Row = { label: string; get: (m: DaemonMetrics) => string };
const metrics: Row[] = [
  { label: 'Modeled cost', get: m => bp(m.costBps) },
  { label: 'Expected net excess return', get: m => bp(m.expectedExcessBps) },
  { label: 'Expected shortfall · 97.5%', get: m => bp(m.expectedShortfallBps) },
  { label: 'Return / expected shortfall', get: m => m.rewardToRisk === null ? 'Undefined' : m.rewardToRisk.toFixed(3) },
  { label: 'Market-gap drawdown', get: m => bp(m.drawdownBps.market_gap) },
  { label: 'Funding-squeeze drawdown', get: m => bp(m.drawdownBps.funding_squeeze) },
  { label: 'Day 1 liquidity surplus', get: m => cents(m.liquiditySurplusCents[0]) },
  { label: 'Day 7 liquidity surplus', get: m => cents(m.liquiditySurplusCents[1]) },
  { label: 'Day 30 liquidity surplus', get: m => cents(m.liquiditySurplusCents[2]) },
  { label: 'Gross exposure', get: m => cents(m.grossCents) },
  { label: 'Gross leverage', get: m => m.grossLeverage.toFixed(3) + '×' },
  { label: 'Loss cap', get: m => cents(m.lossCapCents) },
  { label: 'Collateral headroom', get: m => cents(m.collateralHeadroomCents) },
];

interface ReviewProps {
  action: string;
  reasons: string[];
  comparisons: DaemonComparison[];
  label: string;
}

export default function ReviewResult({ action, reasons, comparisons, label }: ReviewProps) {
  const [index, setIndex] = useState(0);
  const selected = comparisons[index] ?? comparisons[0];
  return <section className="dc-decision" data-outcome={action} aria-label={label} aria-live="polite">
    <div className="dc-decision-heading"><h3>{action}</h3><span>{label}</span></div>
    {reasons.length > 0 ? <ul className="dc-reasons">{reasons.map(reason => <li key={reason}>{reasonText(reason)}</li>)}</ul> :
      <p className="dc-muted">{action === 'ALLOW' ? 'All tested fill combinations cleared the policy checks.' :
        action === 'UNWIND_ONLY' ? 'Full fill reduces gross exposure and each tested fill cleared the risk-reduction checks.' : 'The gate withheld approval.'}</p>}
    {selected && <>
      {comparisons.length > 1 && <label>Fill combination<select value={comparisons[index] ? index : 0} onChange={e => setIndex(Number(e.target.value))}>
        {comparisons.map((c, i) => <option key={i} value={i}>Pending mask {c.pendingMask} · proposal mask {c.proposalMask}</option>)}</select></label>}
      <table className="dc-metrics"><caption>Policy measures for the selected fill combination</caption>
        <thead><tr><th scope="col">Measure</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>{metrics.map(m => <tr key={m.label}><th scope="row">{m.label}</th>
          <td>{m.get(selected.baseline)}</td><td>{m.get(selected.projected)}</td></tr>)}</tbody></table>
    </>}
  </section>;
}
