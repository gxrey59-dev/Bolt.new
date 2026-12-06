import { lazy, Suspense, useState } from 'react';
import { DAEMON_INSTRUMENTS, evaluateDaemonMandate, type DaemonDecision } from '../../../supabase/functions/_shared/daemonMandate';
import { cases, replayFrame, replayTime, type CaseId } from './fixtures';
import GateAudit from './GateAudit';
import ReviewResult from './ReviewResult';
import './daemon.css';

const OperatorReview = lazy(() => import('./OperatorReview'));
const MaxwellGatePanel = lazy(() => import('../hedgePowers/MaxwellGatePanel'));

function ProposalReplay() {
  const [id, setId] = useState<CaseId>('allow');
  const [source, setSource] = useState(() => JSON.stringify(replayFrame('allow'), null, 2));
  const [decision, setDecision] = useState<DaemonDecision | null>(null);
  const [error, setError] = useState('');
  const [original, setOriginal] = useState(false);
  function choose(value: CaseId) {
    setId(value); setSource(JSON.stringify(replayFrame(value), null, 2)); setDecision(null); setError('');
  }
  function run() {
    setDecision(null); setError('');
    try {
      const input: unknown = JSON.parse(source);
      setDecision(evaluateDaemonMandate(input, Date.parse(replayTime)));
    } catch { setError('Enter a valid proposal JSON document to run this replay.'); }
  }

  return <>
    <section className="dc-pane dc-replay" aria-label="Proposal replay">
      <div className="dc-section-head"><div><h2>Proposal replay</h2>
        <p>Try a synthetic case or edit its inputs. The replay uses the fixture clock and stays in this tab.</p></div></div>
      <div className="dc-replay-columns">
        <div><label>Replay case<select value={id} onChange={e => choose(e.target.value as CaseId)}>
          {cases.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
          <div className="dc-clock">Fixture clock <time dateTime={replayTime}>{replayTime.replace('T', ' ').replace('Z', ' UTC')}</time></div>
          <details className="dc-document"><summary>View or edit fixture JSON</summary>
            <label>Local proposal JSON<textarea rows={9} value={source} maxLength={240_000} spellCheck={false} onChange={e => {
              setSource(e.target.value); setDecision(null); setError('');
            }} /></label>
            <button type="button" onClick={() => choose(id)}>Restore selected case</button>
          </details>
          <button className="dc-primary" type="button" onClick={run}>Run replay</button>
          {error && <p role="alert" className="dc-error">{error}</p>}
        </div>
        <div className="dc-method">
          <h3>What the gate compares</h3>
          <dl><dt>Tail risk</dt><dd>Net excess return against expected shortfall, including fees and an uncertainty margin.</dd>
            <dt>Drawdown</dt><dd>Peak-to-trough declines on market-gap and funding-squeeze paths.</dd>
            <dt>Liquidity</dt><dd>Cash and realizable proceeds against margin and redemptions at 1, 7 and 30 days.</dd></dl>
        </div>
      </div>
      <details className="dc-policy"><summary>Mandate and approved instruments</summary>
        <p>Each proposal supplies 80 matched one-day scenarios and a portfolio state for every independent fill combination. The gate checks the submitted marks, coverage and reconciliation attestations alongside cash and exposure limits.</p>
        <dl>{Object.entries(DAEMON_INSTRUMENTS).map(([strategy, symbols]) => <div key={strategy}>
          <dt>{{ t_bills: 'Treasury bills', basis: 'Basis trades', liquidity_provision: 'Liquidity provision',
            defined_risk_convexity: 'Defined-risk convexity', capped_short_vol: 'Collateralized, capped-loss volatility selling' }[strategy]}</dt>
          <dd>{symbols.join(' · ')}</dd></div>)}</dl>
        <p>A risk-reducing override must lower gross exposure on full fill and pass the checks on each partial fill. Missing evidence returns a veto.</p>
      </details>
      {decision && <><ReviewResult key={id + source} label="Replay decision" action={decision.action}
        reasons={decision.reasons} comparisons={decision.comparisons} />
        <p className="dc-muted">Local replay · {decision.policyVersion} · simulated review time</p></>}
    </section>
    <details className="dc-legacy" onToggle={e => setOriginal(e.currentTarget.open)}>
      <summary>Original Maxwell’s Gate</summary>
      {original && <Suspense fallback={<p>Loading original replay…</p>}><MaxwellGatePanel showMandateLink={false} /></Suspense>}
    </details>
  </>;
}

const names = { replay: 'Proposal replay', audit: 'Public audit', operator: 'Operator review' } as const;
export default function DaemonCapital({ operator = false }: { operator?: boolean }) {
  const [tab, setTab] = useState<keyof typeof names>('replay');
  const active = tab === 'operator' && !operator ? 'replay' : tab;
  return <section className="daemon-desk" aria-label="Daemon Capital risk desk">
    <header className="dc-header"><div><p className="dc-brand">Maxwell’s Gate</p>
      <h1>Daemon Capital</h1><p>Review each proposed trade against the portfolio’s tail risk, drawdown and cash obligations.</p></div>
      <span className="dc-mode">Decision-only mandate</span></header>
    <nav aria-label="Daemon Capital views" className="dc-nav">
      {(Object.entries(names) as [keyof typeof names, string][]).filter(([key]) => key !== 'operator' || operator).map(([key, name]) =>
        <button type="button" key={key} aria-pressed={active === key} onClick={() => setTab(key)}>{name}</button>)}</nav>
    {active === 'replay' ? <ProposalReplay /> : active === 'audit' ? <GateAudit /> :
      <Suspense fallback={<p role="status">Loading operator review…</p>}><OperatorReview /></Suspense>}
  </section>;
}
