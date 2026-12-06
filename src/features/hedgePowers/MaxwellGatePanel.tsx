import { useEffect, useRef, useState } from 'react';
import { loadHedgeMarket } from './market.ts';
import { assessMaxwellReadiness } from './maxwellReadiness.ts';
import { captureArena, applyArenaPower } from '../xmen/arenaBridge.ts';
import { evaluateMaxwell, MAXWELL_FRAMES, MAXWELL_POLICY } from './maxwell.ts';
import type { GateDecision, GateMetrics } from './maxwell.ts';
import { verifyMaxwellFixture } from './maxwellAudit.ts';
import { parseGateFrame } from './maxwellJson.ts';
import './maxwell.css';

const cases = ['Within policy', 'Stress loss above cap', 'Independent fills', 'Stale snapshot', 'Thin market exit',
  'Cash reserve shortfall', 'Approved unwind', 'Unwind would go short', 'Symbol outside policy'];
const explanations: Record<string, string> = {
  within_all_hard_limits: 'Every modeled fill combination stays inside the fixture policy limits.',
  verified_risk_reduction: 'The requested sales reduce exposure without increasing modeled risk in any fill combination.',
  stressed_loss_cents: 'At least one shock pushes modeled loss above the policy cap.',
  gross_exposure_cents: 'Total absolute position value exceeds the exposure cap.',
  largest_position_cents: 'One position exceeds the concentration cap.',
  liquidity_days_x100: 'A position would take longer to exit than the policy allows at its stressed participation rate.',
  collateral_required_cents: 'The modeled collateral requirement exceeds the cap.',
  uncovered_sell: 'A possible fill would sell more units than the portfolio holds.',
  cash_floor_cents: 'Cash reserved for pending buys and fees leaves less than the required cash floor.',
  available_collateral_cents: 'Remaining cash after reserves and collateral falls below the minimum.',
  instrument_not_allowed: 'The proposal names a symbol outside the policy whitelist.',
  snapshot_stale: 'Portfolio data are too old relative to the proposal timestamp.',
  snapshot_from_future: 'The snapshot is dated after the proposal timestamp.',
  snapshot_not_reconciled: 'The snapshot lacks an affirmative reconciliation flag.',
  unwind_must_only_sell_existing_positions: 'A reduce-only proposal contains a buy.',
  pending_orders_must_be_reconciled_before_unwind: 'An existing pending order could produce short inventory.',
  unwind_can_create_short_inventory: 'Some combination of pending orders and proposed sales would create a short position.',
  unwind_worsens_portfolio_risk: 'At least one proposed fill increases a modeled risk measure.',
  unwind_worsens_specific_stress_scenario: 'A requested sale makes at least one named stress scenario worse.',
  unwind_worsens_cash_or_collateral_below_floor: 'The unwind worsens cash or collateral below its floor.',
  unwind_does_not_reduce_exposure: 'The complete unwind fails to reduce gross exposure.',
};
const measures: { key: keyof GateMetrics; label: string; limit?: keyof typeof MAXWELL_POLICY.limits }[] = [
  { key: 'stressed_loss_cents', label: 'Worst stress loss', limit: 'max_stressed_loss_cents' },
  { key: 'gross_exposure_cents', label: 'Gross exposure', limit: 'max_gross_exposure_cents' },
  { key: 'largest_position_cents', label: 'Largest position', limit: 'max_position_cents' },
  { key: 'liquidity_days_x100', label: 'Time to exit', limit: 'max_liquidity_days_x100' },
  { key: 'collateral_required_cents', label: 'Collateral required', limit: 'max_collateral_required_cents' },
  { key: 'short_inventory_cents', label: 'Short inventory' },
  { key: 'cash_floor_cents', label: 'Cash after reserves', limit: 'min_cash_cents' },
  { key: 'available_collateral_cents', label: 'Available collateral', limit: 'min_available_collateral_cents' },
];
function formatMetric(key: keyof GateMetrics, amount: bigint) {
  const absolute = amount < 0n ? -amount : amount;
  const value = (absolute / 100n).toLocaleString('en-US') + '.' + (absolute % 100n).toString().padStart(2, '0');
  return key === 'liquidity_days_x100' ? value + ' d' : (amount < 0n ? '−$' : '$') + value;
}
export default function MaxwellGatePanel({ showMandateLink = true }: { showMandateLink?: boolean } = {}) {
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<'fixture' | 'custom'>('fixture');
  const [source, setSource] = useState(() => JSON.stringify(MAXWELL_FRAMES[0], null, 2));
  const [decision, setDecision] = useState<GateDecision | null>(() => evaluateMaxwell(MAXWELL_FRAMES[0]));
  const [error, setError] = useState('');
  const [verification, setVerification] = useState('');
  const [busy, setBusy] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  const [readiness, setReadiness] = useState<ReturnType<typeof assessMaxwellReadiness> | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState('');
  const [preview, setPreview] = useState('');
  useEffect(() => () => activeRead.current?.abort(), []);
  async function checkReadiness() {
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    const board = captureArena();
    setReading(true); setReadiness(null); setReadError(''); setPreview('');
    try {
      const snapshot = await loadHedgeMarket(controller.signal);
      if (controller.signal.aborted || activeRead.current !== controller) return;
      const result = assessMaxwellReadiness(snapshot, Date.now());
      setReadiness(result);
      if (board && result.shield) setPreview(applyArenaPower(board, result.shield) ?? '');
    } catch {
      if (!controller.signal.aborted) setReadError('The public read could not complete. Gate held.');
    } finally {
      if (!controller.signal.aborted && activeRead.current === controller) setReading(false);
    }
  }
  function selectCase(i: number) {
    setIndex(i); setMode('fixture'); setError('');
    setSource(JSON.stringify(MAXWELL_FRAMES[i], null, 2));
    setDecision(evaluateMaxwell(MAXWELL_FRAMES[i]));
  }
  function runCustom() {
    setError('');
    try { setDecision(evaluateMaxwell(parseGateFrame(source), MAXWELL_POLICY, 'CLIENT_REPLAY')); }
    catch (e) { setDecision(null); setError(e instanceof Error ? e.message : 'Could not read this frame'); }
  }
  async function verify() {
    setBusy(true); setVerification('');
    try {
      const result = await verifyMaxwellFixture();
      setVerification(result.verified
        ? 'Verified all nine original inputs and decisions against the published SHA-256 checkpoint. 1 ALLOW · 7 VETO · 1 UNWIND_ONLY. ' + result.tip
        : 'Verification failed. The replay differs from the original checkpoint.');
    } catch { setVerification('Unable to verify SHA-256 on this device.'); }
    finally { setBusy(false); }
  }
  return <section className="mg-panel" aria-label="Maxwell’s Gate replay">
    <h3>Maxwell’s Gate</h3>
    {showMandateLink && <a href="#daemon-capital" onClick={() => window.dispatchEvent(new Event('rise:close-powers'))}>Open Daemon Capital’s fund mandate</a>}
    <p>Replay a long-only proposal against stress, exposure, liquidity and collateral limits. Each result is a local simulation for human review.</p>
    <div className="mg-live">
      <button type="button" disabled={reading} onClick={checkReadiness}>{reading ? 'Checking public market…' : 'Check current gate readiness'}</button>
      <p>The current check reads public BTC/USD and ETH/USD hourly closes. A fresh close can show a defensive preview on the active arena turn.</p>
      {readError && <p role="alert">{readError}</p>}
      {readiness && <div role="status">
        <strong>VETO · Gate held</strong>
        <p>Public readiness check · {readiness.source}</p>
        <p>Observed {readiness.observedAt ?? 'unavailable'} · Fetched {readiness.fetchedAt} · Checked {readiness.checkedAt}</p>
        {readiness.ageSeconds !== null && <p>Observation age {readiness.ageSeconds.toFixed(1)} s · Maximum {MAXWELL_POLICY.max_age_seconds} s</p>}
        <ul>{readiness.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        {preview && <p>Arena · {preview}</p>}
      </div>}
    </div>
    <div className="mg-controls">
      <label>Fixture case<select value={index} onChange={e => selectCase(Number(e.target.value))}>
        {MAXWELL_FRAMES.map((frame, i) => <option key={frame.request_id} value={i}>{cases[i]}</option>)}
      </select></label>
      <button type="button" onClick={() => {
        if (mode === 'custom') selectCase(index);
        else { setMode('custom'); setDecision(null); setError(''); }
      }}>{mode === 'custom' ? 'Return to fixture' : 'Edit a local frame'}</button>
    </div>
    {mode === 'custom' && <div className="mg-editor">
      <label>Custom frame JSON<textarea value={source} spellCheck={false} onChange={e => {
        setSource(e.target.value); setDecision(null); setError('');
      }} /></label>
      <p>Use settled cash and marks in cents, whole signed order units and UTC timestamps. LIQ and THIN are the two fixture instruments. Custom input stays in this panel.</p>
      <button type="button" onClick={runCustom}>Evaluate custom frame</button>
    </div>}
    {error && <p className="mg-error" role="alert">Frame rejected. {error}</p>}
    {decision && <div className="mg-decision" data-outcome={decision.action} aria-live="polite">
      <div className="mg-head"><strong>{decision.action}</strong><span>{decision.origin === 'FIXTURE' ? 'Original fixture' : 'User-supplied replay'} · {decision.policy_version}</span></div>
      <p className="mg-id">{decision.request_id} · {decision.as_of ?? 'Invalid timestamp'}</p>
      <ul>{decision.reasons.map(reason => <li key={reason}>{explanations[reason] ?? reason.replace(/_/g, ' ')}</li>)}</ul>
      {decision.baseline && decision.projected && <details>
        <summary>Compare risk measures</summary>
        <div className="mg-scroll"><table><caption>Worst value for each measure across independent fills</caption>
          <thead><tr><th scope="col">Measure</th><th scope="col">Before</th><th scope="col">With proposal</th><th scope="col">Policy</th></tr></thead>
          <tbody>{measures.map(({ key, label, limit }) => <tr key={key}><th scope="row">{label}</th>
            <td>{formatMetric(key, decision.baseline![key])}</td><td>{formatMetric(key, decision.projected![key])}</td>
            <td>{limit?.startsWith('min_') ? '≥ ' : '≤ '}{formatMetric(key, BigInt(limit ? MAXWELL_POLICY.limits[limit] : 0))}</td>
          </tr>)}</tbody></table></div>
      </details>}
    </div>}
    <details className="mg-method"><summary>Policy and provenance</summary>
      <p>Daemon Capital · Maxwell’s Gate · fixture.v1. The original nine cases replay independently. The gate tests every combination of pending and proposed fills, reserves buys and fees, and excludes unsettled sale proceeds. An unwind must reduce gross exposure without worsening any stress scenario.</p>
      <p>Maxwell’s imagined gate sorts molecules using information about their motion. Here the gate sorts proposals using a stated risk policy. All values and thresholds in the supplied cases are fictional.</p>
      <a href="https://en.wikipedia.org/wiki/Maxwell%27s_demon" target="_blank" rel="noreferrer">Read about Maxwell’s thought experiment</a>
    </details>
    <button type="button" onClick={verify} disabled={busy}>{busy ? 'Checking fixture chain…' : 'Verify nine-case audit'}</button>
    {verification && <p className="mg-verification" role="status">{verification}</p>}
  </section>;
}
