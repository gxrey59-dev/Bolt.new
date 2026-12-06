import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Activity, BookOpen, Box, Scale } from 'lucide-react';
import { hedgeLimits, type HedgeScenarioInput } from '../hedge/model';
import { applyArenaPower, captureArena, playsArenaMove } from '../xmen/arenaBridge';
import type { PowerResult } from '../xmen/types';
import { phantomPowers, phantomScope } from './phantom';
import { geometryPowers } from './geometry';
import { glassPowers, glassScope } from './glass';
import GlassCasebook from './GlassCasebook';
import { runHedgePower } from './runtime';
import type { HedgePower, HedgePowerFamily } from './types';
import './hedgePowers.css';

export type { HedgePowerFamily } from './types';

const MaxwellGatePanel = lazy(() => import('./MaxwellGatePanel'));
const families = [
  { id: 'phantom', name: 'Danny Phantom', icon: Activity },
  { id: 'geometry', name: 'Sacred geometry', icon: Box },
  { id: 'maxwell', name: 'Maxwell’s Gate', icon: Scale },
  { id: 'glass', name: 'Mr. Glass', icon: BookOpen },
] as const;
const catalogs = {
  phantom: { powers: phantomPowers, label: 'Danny Phantom coverage', scope: `${phantomPowers.length} power readings. ${phantomScope}` },
  geometry: { powers: geometryPowers, label: 'Geometry model coverage', scope:
    `${geometryPowers.length} models use mathematical shapes and proportions to set portfolio weights or define stress scenarios. Their predictive value for market prices is unverified.` },
  glass: { powers: glassPowers, label: 'Elijah Price coverage', scope: `${glassPowers.length} readings. ${glassScope}` },
};
const states = { verified: 'Verified market inputs', stale: 'Historical inputs', unavailable: 'Market inputs unavailable' };
const formats = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });

function Scenario({ powers, casebook }: { powers: readonly HedgePower[]; casebook: boolean }) {
  const prefix = useId();
  const [chosen, setChosen] = useState(powers[0].id);
  const power = powers.find(item => item.id === chosen) ?? powers[0];
  const [reduction, setReduction] = useState('25');
  const [shock, setShock] = useState('-10');
  const [cost, setCost] = useState('10');
  const scenario: HedgeScenarioInput = { reductionPct: Number(reduction), shockPct: Number(shock), costBps: Number(cost) };
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ value: PowerResult; board: string | null } | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  function invalidate() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setError('');
    setResult(null);
  }

  async function calculate() {
    if (pending.current || !form.current?.reportValidity()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    const board = captureArena();
    try {
      const reading = await runHedgePower(power, scenario, controller.signal);
      if (pending.current !== controller || controller.signal.aborted) return;
      const effect = reading.state === 'verified' && reading.id === power.arena
        ? applyArenaPower(board, reading)
        : board ? 'This arena effect requires fresh, verified market inputs.' : null;
      setResult({ value: reading, board: effect });
    } catch {
      if (pending.current === controller && !controller.signal.aborted) {
        setError('The market read could not complete. Run the power again to refresh it.');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const observed = Date.parse(result?.value.observedAt ?? '');
  return <div className="hp-layout">
    <div className="hp-selection">
      <label htmlFor={prefix + '-power'}>Power</label>
      <select id={prefix + '-power'} value={power.id} onChange={event => { invalidate(); setChosen(event.target.value); }}>
        {powers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <div className="hp-basis">
        <h3>{power.name}</h3>
        <p>{power.basis}</p>
        <a href={power.source} target="_blank" rel="noreferrer">Source for {power.name} <ArrowUpRight aria-hidden="true" size={14} /></a>
      </div>
    </div>
    <div className="hp-work">
      <h3>{power.hedgeTerm}</h3>
      <p className="hp-model">$100 model · $50 BTC and $50 ETH</p>
      <form ref={form} onSubmit={event => { event.preventDefault(); void calculate(); }}>
        <div className="hp-fields">
          <label>Exposure reduction (%)
            <input type="number" required min={hedgeLimits.reductionPct[0]} max={hedgeLimits.reductionPct[1]} step="any"
              value={reduction} onChange={event => { invalidate(); setReduction(event.target.value); }} />
          </label>
          <label>Price shock (%)
            <input type="number" required min={hedgeLimits.shockPct[0]} max={hedgeLimits.shockPct[1]} step="any"
              value={shock} onChange={event => { invalidate(); setShock(event.target.value); }} />
          </label>
          <label>Conversion cost (bps)
            <input type="number" required min={hedgeLimits.costBps[0]} max={hedgeLimits.costBps[1]} step="1"
              value={cost} onChange={event => { invalidate(); setCost(event.target.value); }} />
          </label>
        </div>
        <p className="hp-assumptions">Stress scenarios apply the chosen reduction, shock and cost to the model. Historical measures use observed prices. One basis point is 0.01%.</p>
        <button type="submit" className="hp-run" disabled={busy}>{busy ? 'Reading market data…' : 'Run power'}</button>
        {playsArenaMove(power.arena) && <span className="hp-effect-note">Can play one move on an active board.</span>}
      </form>
      <div aria-live="polite" aria-atomic="true">
        {error && <p className="hp-error">{error}</p>}
        {result && <section aria-label="Hedge power result" className={'hp-result hp-' + result.value.state}>
          <div className="hp-result-head"><span>{states[result.value.state]}</span>
            {result.value.observedAt && Number.isFinite(observed) &&
              <time dateTime={result.value.observedAt}>Observed {formats.format(observed)} UTC</time>}
          </div>
          <p>{result.value.summary}</p>
          {result.board && <p className="hp-board">{result.board}</p>}
          {result.value.details.length > 0 && <ul>{result.value.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul>}
          {result.value.sources.length > 0 && <p className="hp-source">{result.value.sources.join(' · ')}</p>}
        </section>}
      </div>
      {casebook && <GlassCasebook power={power} scenario={scenario} reading={result?.value ?? null} />}
    </div>
  </div>;
}

export default function HedgePowerLab({ initialFamily = 'phantom' }: { initialFamily?: HedgePowerFamily }) {
  const id = useId();
  const [family, setFamily] = useState<HedgePowerFamily>(initialFamily);
  const catalog = family === 'maxwell' ? null : catalogs[family];
  return <section className="hp-lab" aria-labelledby={id + '-title'}>
    <header className="hp-header">
      <h2 id={id + '-title'}>Hedge power lab</h2>
      {family === 'glass' ? <h3 className="hp-character">Elijah Price (Mr. Glass)</h3> : <p>Market scenarios and proposal checks</p>}
    </header>
    <div role="group" aria-label="Power family" className="hp-families">
      {families.map(({ id: value, name, icon: Icon }) => <button key={value} type="button"
        aria-pressed={family === value} onClick={() => setFamily(value)}>
        <Icon size={16} aria-hidden="true" />{name}
      </button>)}
    </div>
    {catalog ? <Scenario key={family} powers={catalog.powers} casebook={family === 'glass'} /> :
      <Suspense fallback={<p role="status">Loading Maxwell’s Gate…</p>}><MaxwellGatePanel /></Suspense>}
    {catalog && <details key={family + "-coverage"} className="hp-scope">
      <summary>{catalog.label}</summary>
      <p>{catalog.scope}</p>
    </details>}
  </section>;
}
