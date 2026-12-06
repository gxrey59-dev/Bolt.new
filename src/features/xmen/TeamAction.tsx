import { useLayoutEffect, useRef, useState } from 'react';
import type { RosterMember } from './roster';
import { applyArenaPower, captureArena, playsArenaMove } from './arenaBridge';
import { publicPowerLabels, runPublicPowerSet } from './publicOperations';
import { powerLabels, type PowerId, type PowerResult } from './types';
import { combineTeamReadings } from './team';

export default function TeamAction({ members, publicPractice, team }: {
  members: readonly RosterMember[]; publicPractice: boolean; team: string;
}) {
  const roles = [...new Set(members.flatMap(member => member.roles))];
  const [lead, setLead] = useState<PowerId>(roles[0]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ result: PowerResult; arena: string | null } | null>(null);
  const [error, setError] = useState('');
  const active = useRef(false);
  const running = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const labels = publicPractice ? publicPowerLabels : powerLabels;
  const fastball = ['wolverine', 'colossus'].every(id => members.some(member => member.id === id));
  async function run(special = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setOutcome(null);
    const capture = captureArena();
    try {
      const required: PowerId[] = special ? ['shield', 'trace', 'charge'] : roles;
      const results = publicPractice ? await runPublicPowerSet(required) : await (await import('./operations')).runPowerSet(required);
      if (!active.current) return;
      const result = combineTeamReadings(required, results, special ? 'charge' : lead);
      if (special) result.summary = 'Fastball Special · ' + result.summary;
      const arena = result.state === 'verified' ? applyArenaPower(capture, result) : null;
      setOutcome({ result, arena });
    } catch {
      if (active.current) setError('The team operation could not read its sources.');
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }
  return <section className="xp-team" aria-label={team + ' team operation'}>
    <h3>Team operation</h3>
    <p>{members.length} profiles contribute {roles.length} distinct powers.</p>
    <label>Lead power <select value={lead} disabled={busy} onChange={e => { setLead(e.target.value as PowerId); setOutcome(null); }}>
      {roles.map(id => <option value={id} key={id}>{labels[id]}</option>)}
    </select></label>
    {playsArenaMove(lead) && <p>On a manual arena turn this can play one move.</p>}
    <button type="button" disabled={busy} onClick={() => void run()}>{busy ? 'Reading team evidence…' : 'Run team operation'}</button>
    {fastball && <div>
      <button type="button" disabled={busy} onClick={() => void run(true)}>Fastball Special</button>
      <p>Colossus and Wolverine combine three verified readings for one impact-ranked arena move.</p>
    </div>}
    <div role="status">
      {error && <p>{error}</p>}
      {outcome && <><p>{outcome.result.summary}</p>{outcome.arena && <p>{outcome.arena}</p>}
        <details><summary>Team readings</summary><ul>{outcome.result.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul></details></>}
    </div>
  </section>;
}
