import { useEffect, useState } from 'react';
import type { HedgeScenarioInput } from '../hedge/model';
import type { PowerResult } from '../xmen/types';
import type { HedgePower } from './types';
import { casebookKey, makeCasebookEntry, readCasebook, saveEntry, type CasebookEntry } from './glassCasebookModel';
import './glassCasebook.css';

interface Props {
  power: HedgePower;
  scenario: HedgeScenarioInput;
  reading: PowerResult | null;
}

export default function GlassCasebook({ power, scenario, reading }: Props) {
  const [entries, setEntries] = useState<CasebookEntry[]>(() => {
    try { return readCasebook(sessionStorage); } catch { return []; }
  });
  const [message, setMessage] = useState('');
  const [showJson, setShowJson] = useState(false);
  const candidate = makeCasebookEntry(power, scenario, reading);
  const json = JSON.stringify({ format: 'rise.glass.casebook.v1', entries }, null, 2);

  useEffect(() => {
    const sync = () => {
      try { setEntries(readCasebook(sessionStorage)); } catch { setMessage('Unable to read this tab’s casebook.'); }
    };
    window.addEventListener(casebookKey, sync);
    return () => window.removeEventListener(casebookKey, sync);
  }, []);

  function save() {
    if (!candidate) return;
    try {
      const saved = saveEntry(sessionStorage, candidate);
      setEntries(saved.entries);
      if (saved.added) window.dispatchEvent(new Event(casebookKey));
      setMessage(saved.added ? 'Saved this reading.' : 'This reading is already in your casebook.');
    } catch (error) {
      setMessage(error instanceof Error && error.message.startsWith('The casebook is full') ? error.message : 'Unable to save to this tab’s session storage.');
    }
  }

  function remove(entry: CasebookEntry) {
    try {
      const encoded = JSON.stringify(entry);
      const next = readCasebook(sessionStorage).filter(item => JSON.stringify(item) !== encoded);
      sessionStorage.setItem(casebookKey, JSON.stringify(next));
      window.dispatchEvent(new Event(casebookKey));
      setMessage('Removed the saved reading.');
    } catch { setMessage('Unable to update this tab’s casebook.'); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(json); setMessage('Copied casebook JSON.'); }
    catch { setShowJson(true); setMessage('Select and copy the JSON below.'); }
  }

  return <section className="glass-casebook" aria-label="Limited Edition casebook">
    <h3>Limited Edition casebook</h3>
    <p>Keep a reading with its method, settings and dated market sources. Entries stay in this browser tab for the session.</p>
    <button type="button" disabled={!candidate} onClick={save}>Save verified reading</button>
    <div role="status">{message}</div>
    {entries.length > 0 && <details>
      <summary>Saved readings ({entries.length})</summary>
      <ul>{entries.map(entry => <li key={JSON.stringify(entry)}>
        <strong>{entry.name} · {entry.result}</strong>
        <time dateTime={entry.observedAt}>{entry.observedAt.replace('T', ' ').replace('.000Z', ' UTC')}</time>
        <p>{entry.method.join(' ')}</p>
        <button type="button" aria-label={'Remove saved reading for ' + entry.name} onClick={() => remove(entry)}>Remove</button>
      </li>)}</ul>
      <button type="button" onClick={() => void copy()}>Copy casebook JSON</button>
      <button type="button" aria-expanded={showJson} onClick={() => setShowJson(!showJson)}>{showJson ? 'Hide JSON' : 'View JSON'}</button>
      {showJson && <textarea readOnly aria-label="Casebook JSON" rows={7} value={json} onFocus={e => e.target.select()} />}
    </details>}
  </section>;
}
