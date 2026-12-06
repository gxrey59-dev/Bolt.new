import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, CheckCircle2, CircleAlert, Clock3, Search, X } from 'lucide-react';
import { coverage, roster } from './roster';
import TeamAction from './TeamAction';
import { fieldTeams } from './fieldTeams';
import { powerLabels, type PowerId, type PowerResult } from './types';
import { publicPowerLabels, runPublicPower } from './publicOperations';
import { applyArenaPower, captureArena, playsArenaMove } from './arenaBridge';
import './powerStation.css';

import type { PowerView } from './PowerOverlayHost';

const HedgePowerLab = lazy(() => import('../hedgePowers/HedgePowerLab'));

type Member = (typeof roster)[number];

const issueTeams = new Set(fieldTeams.map(lineup => lineup.team));
const rosterGroups = [...new Set(roster.flatMap(member => member.teams))].filter(team => !issueTeams.has(team)).sort();
const labels = { verified: 'Verified', stale: 'Historical', unavailable: 'Unavailable' };
const observedTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

function normalize(text: string) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

const searchIndex = new Map(roster.map(member => [member.id, normalize([
  member.name, member.identity, member.power, member.era, ...member.teams, ...member.roles,
].join(' '))]));

function MemberPowers({ member, publicPractice, overlay }: { member: Member; publicPractice: boolean; overlay: boolean }) {
  const actionLabels = publicPractice ? publicPowerLabels : powerLabels;
  const [pending, setPending] = useState<PowerId | null>(null);
  const [outcome, setOutcome] = useState<{ result: PowerResult; arena: string | null } | null>(null);
  const [error, setError] = useState('');
  const active = useRef(false);
  const inFlight = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function activate(id: PowerId) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(id);
    setError('');
    setOutcome(null);
    try {
      const board = captureArena();
      const result = publicPractice
        ? await runPublicPower(id)
        : await (await import('./operations')).runPower(id);
      // The person can close the dialog or switch members while the read is pending.
      if (!active.current) return;
      const arena = result.state === 'verified'
        ? applyArenaPower(board, result)
        : board ? 'The arena needs a current, verified reading to use this power.' : null;
      setOutcome({ result, arena });
    } catch {
      if (active.current) setError('The power could not complete. Try again.');
    } finally {
      inFlight.current = false;
      if (active.current) setPending(null);
    }
  }

  const result = outcome?.result;
  const observed = result?.observedAt ? Date.parse(result.observedAt) : NaN;
  return <article className="xp-member" aria-label={member.name + ' powers'}>
    <div className="xp-name">
      <div>
        <h3>{member.name}</h3>
        {member.identity && member.identity !== member.name && <p>{member.identity}</p>}
      </div>
      <a href={member.source} rel="noreferrer" target="_blank" aria-label={'Read profile for ' + member.name}>
        Profile <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
    <p className="xp-canon">{member.power}</p>
    <p className="xp-membership">{member.teams.join(' · ')}</p>
    <div className="xp-operations">
      <h4>{publicPractice ? 'Public operations' : 'Bolt operations'}</h4>
      <div className="xp-actions">
        {member.roles.map(id => <button key={id} type="button" disabled={pending !== null} onClick={() => void activate(id)}>
          <span>{actionLabels[id]} <span aria-hidden="true">→</span></span>
          {overlay && playsArenaMove(id) && <small>Plays one move on an active board</small>}
        </button>)}
      </div>
    </div>
    <div aria-live="polite" aria-atomic="true" className="xp-feedback">
      {pending && <p className="xp-reading">Running {actionLabels[pending].toLowerCase()}…</p>}
      {error && <p className="xp-error">{error}</p>}
      {result && <section className={'xp-result xp-' + result.state} aria-label="Operation result">
        <div className="xp-result-head">
          <span>{result.state === 'verified' ? <CheckCircle2 size={15} aria-hidden="true" /> :
            result.state === 'stale' ? <Clock3 size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
            {labels[result.state]}</span>
          {result.observedAt && Number.isFinite(observed) && <time dateTime={result.observedAt}>Observed {observedTime.format(observed)}</time>}
        </div>
        <p>{result.summary}</p>
        {outcome?.arena && <p className="xp-arena-result">{outcome.arena}</p>}
        {result.details.length > 0 && <ul>{result.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul>}
        {result.sources.length > 0 && <p className="xp-sources">Source · {result.sources.join(' · ')}</p>}
      </section>}
    </div>
  </article>;
}

function Roster({ publicPractice, titleId, overlay = false }: { publicPractice: boolean; titleId: string; overlay?: boolean }) {
  const prefix = useId();
  const [query, setQuery] = useState('');
  const [team, setTeam] = useState('');
  const [selected, setSelected] = useState('');
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const matches = roster.filter(member =>
    (!team || member.teams.some(value => value === team))
    && terms.every(term => searchIndex.get(member.id)?.includes(term)));
  const member = matches.find(entry => entry.id === selected) ?? matches[0];
  const issue = fieldTeams.find(lineup => lineup.team === team);
  return <section className="xmen-station" aria-labelledby={titleId}>
    <header className="xp-title">
      <h2 id={titleId}>X-Men powers</h2>
      <p>{publicPractice ? 'Run a public reading to power your next arena action.' : 'Run a member’s operation. On an active board, a verified reading powers an arena action.'}</p>
      <button type="button" className="xp-family-link" onClick={() => window.dispatchEvent(new Event('rise:open-hedge-powers'))}>
        Danny Phantom, sacred geometry, Maxwell’s Gate &amp; Mr. Glass
      </button>
    </header>
    <div className="xp-body">
      <div className="xp-roster">
        <label htmlFor={prefix + '-search'}>Search roster</label>
        <div className="xp-search"><Search size={16} aria-hidden="true" />
          <input type="search" id={prefix + '-search'} placeholder="Name, alias or power" value={query}
            onChange={e => setQuery(e.target.value)} />
        </div>
        <label htmlFor={prefix + '-team'}>Team or lineup</label>
        <select id={prefix + '-team'} value={team} onChange={e => setTeam(e.target.value)}>
          <option value="">All lineups</option>
          <optgroup label="Lineups by issue">
            {fieldTeams.map(lineup => <option key={lineup.team}>{lineup.team}</option>)}
          </optgroup>
          <optgroup label="Roster groups">
            {rosterGroups.map(value => <option key={value}>{value}</option>)}
          </optgroup>
        </select>
        {issue && <a className="xp-issue" href={issue.source} rel="noreferrer" target="_blank">{issue.issue} <ArrowUpRight size={13} aria-hidden="true" /></a>}
        <div className="xp-count"><label htmlFor={prefix + '-member'}>Member</label>
          <span aria-live="polite">{matches.length} of {roster.length}</span>
        </div>
        {member ? <select className="xp-list" id={prefix + '-member'} size={6} value={member.id}
          onChange={e => setSelected(e.target.value)}>
          {matches.map(entry => <option key={entry.id} value={entry.id}>
            {entry.name}{entry.identity && entry.identity !== entry.name ? ' · ' + entry.identity : ''}
          </option>)}
        </select> : <p className="xp-empty">No members match these filters.</p>}
      </div>
      {member && <MemberPowers key={member.id} member={member} publicPractice={publicPractice} overlay={overlay} />}
    </div>
    {team && <TeamAction key={team} members={roster.filter(entry => entry.teams.includes(team))} team={team} publicPractice={publicPractice} />}
    <details className="xp-coverage"><summary>Roster coverage</summary>
      <p>{coverage.note}</p>
      <a href={coverage.source} rel="noreferrer" target="_blank">Membership source · {coverage.asOf} <ArrowUpRight size={13} aria-hidden="true" /></a>
    </details>
  </section>;
}

export default function PowerStation() {
  const id = useId();
  return <Roster publicPractice={false} titleId={id} />;
}

export function PowerDialog({ publicPractice, view, close }: { publicPractice: boolean; view: PowerView; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<dialog ref={ref} className="xp-dialog" aria-labelledby={view === 'xmen' ? titleId : undefined}
    aria-label={view === 'xmen' ? undefined : 'Hedge powers'}
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="xp-dialog-content">
      <button type="button" className="xp-close" autoFocus aria-label={view === 'xmen' ? 'Close X-Men powers' : 'Close hedge powers'} onClick={close}>
        <X size={20} aria-hidden="true" />
      </button>
      {view === 'xmen' ? <Roster publicPractice={publicPractice} titleId={titleId} overlay /> :
        <Suspense fallback={<p role="status">Loading hedge powers…</p>}><HedgePowerLab key={view} initialFamily={view} /></Suspense>}
    </div>
  </dialog>, document.body);
}
