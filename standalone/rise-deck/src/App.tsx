import { Activity, ArrowDown, ArrowUp, ChevronRight, Command, CornerDownLeft, Radio, X } from 'lucide-react';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { api, download, exportScorecard, initialStatuses, readSnapshot, runtimeMock } from './client';
import type { Action, Snapshot, StatusMap } from './types';
import { tabs, TabView } from './views';

type Packet = Parameters<typeof readSnapshot>[0];
type RequestBody = { action: string; input: Record<string, string>; override: boolean };
type Notice = { message: string; error?: boolean };
const gatewayNeeded = 'Requires a connected operator gateway';
const transition = { duration: 0.16, ease: [0.22, 1, 0.36, 1] as const };

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="deck-dialog">
        <header className="dialog-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={17} /></button></header>
        {children}
      </section>
    </dialog>
  );
}

function Palette({ close, select, run }: { close: () => void; select: (tab: (typeof tabs)[number]) => void; run: (action: Action) => void }) {
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const matches = tabs.flatMap((tab) => [
    { label: 'Open ' + tab.label, tab, action: null },
    ...tab.actions.map((action) => ({ label: action.label, tab, action }))
  ]).filter((item) => query.toLowerCase().trim().split(/\s+/).every((term) => (item.tab.label + ' ' + item.label).toLowerCase().includes(term)));
  const index = Math.min(highlight, Math.max(0, matches.length - 1));
  const optionId = useId();
  const choose = (item: (typeof matches)[number]) => { close(); select(item.tab); if (item.action) run(item.action); };
  useEffect(() => { document.getElementById(optionId + '-' + index)?.scrollIntoView({ block: 'nearest' }); }, [optionId, index]);
  return (
    <Dialog title="Command palette" close={close}>
      <input autoFocus aria-label="Find a command" aria-controls={optionId} aria-activedescendant={matches.length ? optionId + '-' + index : undefined}
        aria-autocomplete="list" aria-expanded="true" role="combobox" className="palette-search" placeholder="Search tabs or actions…" value={query}
        onChange={(event) => { setQuery(event.target.value); setHighlight(0); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setHighlight(Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
          } else if (event.key === 'Enter' && matches[index]) { event.preventDefault(); choose(matches[index]); }
        }} />
      <div className="palette-list" id={optionId} role="listbox" aria-label="Matching commands">
        {matches.length === 0 && <p className="dialog-note">No matching commands</p>}
        {matches.map((item, i) => (
          <div id={optionId + '-' + i} key={item.tab.id + ':' + (item.action?.id ?? 'open')} role="option" aria-selected={i === index}
            onPointerMove={() => setHighlight(i)} onClick={() => choose(item)} className="palette-item">
            <item.tab.icon size={14} /><span>{item.label}</span><small>{item.tab.label}</small>
          </div>
        ))}
      </div>
      <footer className="palette-hints"><span><ArrowUp size={12} /><ArrowDown size={12} /> Navigate</span><span><CornerDownLeft size={12} /> Run</span><span>Esc Close</span></footer>
    </Dialog>
  );
}

function ActionDialog({ action, close, execute, block }: {
  action: Action; close: () => void; execute: (body: RequestBody) => Promise<string>; block?: string;
}) {
  const [confirmation, review] = useState<RequestBody | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(Array.from(new FormData(event.currentTarget), ([k, v]) => [k, String(v).trim()]));
    const body = confirmation ?? { action: action.id, input, override: Boolean(action.destructive) };
    if (action.destructive && !confirmation) {
      if (!input.overrideReason) { setNotice({ message: 'Enter an override reason.', error: true }); return; }
      review(body);
      return;
    }
    setNotice(null);
    setPending(true);
    try { setNotice({ message: await execute(body) }); }
    catch (error) { setNotice({ message: error instanceof Error ? error.message : 'Action unavailable', error: true }); }
    finally { setPending(false); review(null); }
  }
  return (
    <Dialog title={action.label} close={close}>
      {block ? <p className="dialog-note">{block}</p> : (
        <form className="command-form" onSubmit={submit}>
          {confirmation ? (
            <div className="confirmation-note" role="status">
              <p>Review before confirming. The operator gateway records the override.</p>
              <dl>{Object.entries(confirmation.input).map(([key, value]) => <div key={key}><dt>{action.fields?.find((field) => field.id === key)?.label ?? 'Override reason'}</dt><dd>{value || '—'}</dd></div>)}</dl>
            </div>
          ) : (
            <>
              {action.fields?.map((field) => (
                <label key={field.id}>{field.label}{field.optional && <small> Optional</small>}
                  {field.type === 'textarea' ? <textarea name={field.id} defaultValue={action.initial?.[field.id]} required={!field.optional} rows={5} /> :
                    field.type === 'select' ? <select name={field.id} required={!field.optional} defaultValue={action.initial?.[field.id] ?? ""}><option value="">Select…</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</select> :
                    <input name={field.id} defaultValue={action.initial?.[field.id]} type={field.type === 'number' ? 'number' : 'text'} step="any" required={!field.optional} />}
                </label>
              ))}
              {action.destructive && <label>Override reason<input name="overrideReason" minLength={3} maxLength={500} required /></label>}
            </>
          )}
          <button className={action.destructive ? 'deck-button danger-button' : 'deck-button primary-button'} disabled={pending}
            type="submit">{pending ? 'Submitting…' : confirmation ? 'Confirm override' : action.destructive ? 'Review override' : action.label}</button>
        </form>
      )}
      {notice && <p className={'dialog-note ' + (notice.error ? 'notice-error' : '')} role="status">{notice.message}</p>}
    </Dialog>
  );
}

export default function App({ onExit }: { onExit?: () => void }) {
  const [active, setActive] = useState(0);
  const [mock, setMock] = useState(runtimeMock);
  const [statuses, setStatuses] = useState<StatusMap>(() => initialStatuses(runtimeMock()));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [signal, setSignal] = useState(false);
  const [palette, setPalette] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const reduced = useReducedMotion();
  const prior = useRef(0);
  const rail = useRef<HTMLDivElement>(null);
  const refreshCount = useRef(0);
  const tab = tabs[active];
  const refresh = useCallback(async () => {
    const generation = ++refreshCount.current;
    try {
      const result = await api<{ mock: boolean; adapters: StatusMap }>('/api/status');
      if (generation !== refreshCount.current) return;
      const isMock = runtimeMock() || result.mock === true;
      setMock(isMock);
      setStatuses({ ...initialStatuses(isMock), ...result.adapters });
      const ready = !isMock && result.adapters?.operator?.state === 'READY';
      setConnected(ready);
      const packet = ready ? await api<Packet>('/api/snapshot') : null;
      if (generation === refreshCount.current) setSnapshot(packet ? readSnapshot(packet) : null);
    } catch {
      if (generation !== refreshCount.current) return;
      setConnected(false);
      setStatuses(initialStatuses(runtimeMock()));
      setSnapshot(null);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    setSignal(false);
    if (!connected || mock) return;
    const stream = new EventSource('/api/stream', { withCredentials: true });
    const receive = (event: MessageEvent<string>) => {
      try { const next = readSnapshot(JSON.parse(event.data)); setSnapshot(next); setSignal(Boolean(next)); }
      catch { setSignal(false); }
    };
    stream.addEventListener('snapshot', receive);
    stream.onerror = () => setSignal(false);
    return () => stream.close();
  }, [connected, mock]);
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !action) {
        event.preventDefault(); setPalette((open) => !open);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [action]);
  function select(index: number) {
    if (index === active) return;
    prior.current = active;
    setActive(index);
    rail.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const next = event.key === 'ArrowRight' ? (active + 1) % tabs.length : event.key === 'ArrowLeft' ? (active + tabs.length - 1) % tabs.length :
      event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault(); select(next);
    (rail.current?.children[next] as HTMLElement | undefined)?.focus();
  }
  async function execute(body: RequestBody) {
    let confirmationToken: string | undefined;
    if (body.override) {
      const response = await api<{ confirmationToken: string }>('/api/action/confirm', body);
      confirmationToken = response.confirmationToken;
      if (!confirmationToken) throw new Error('Confirmation could not be issued.');
    }
    const response = await api<{ ok: boolean; message: string; state: string }>('/api/action', { ...body, confirmationToken });
    if (!response.ok && response.state !== 'MOCK') throw new Error(response.message);
    await refresh();
    return response.message;
  }
  function run(item: Action) {
    setNotice(null);
    if (item.local === 'refresh') { void refresh().then(() => setNotice({ message: 'Readback complete. See connection status.' })); return; }
    if (item.local === 'export') {
      try { exportScorecard(snapshot); setNotice({ message: 'Exported confirmed scorecard.' }); }
      catch (error) { setNotice({ message: (error as Error).message, error: true }); }
      return;
    }
    if (item.local === 'contract') {
      void api<Record<string, unknown>>('/.well-known/agent.json')
        .then((doc) => download('agent.json', JSON.stringify(doc, null, 2), 'application/json'))
        .catch(() => setNotice({ message: 'Contract document unavailable.', error: true }));
      return;
    }
    setAction(item);
  }
  const actionStatus = action?.adapter ? statuses[action.adapter] : null;
  const block = !mock && (!connected || (actionStatus && actionStatus.state !== 'READY'))
    ? [gatewayNeeded, ...((actionStatus?.missing.length ? actionStatus : statuses.operator)?.missing ?? [])].join(' · ')
    : undefined;
  const direction = active > prior.current ? 1 : -1;
  return (
    <div className="deck-frame">
      <header className="deck-head">
        {mock && <div role="status" className="mock-banner">MOCK MODE — NOT REAL MONEY</div>}
        <div className="mast">
          <div className="brand"><div className="brand-mark"><Activity size={21} /></div><span>RISE<span className="brand-accent">/</span>DECK</span></div>
          <div className="head-status">
            {onExit && <button type="button" className="deck-button" onClick={onExit}>Pit Lane</button>}
            <span className="signal"><Radio size={14} /><i className={signal ? 'signal-on' : ''} />{mock ? 'MOCK' : signal ? 'LIVE FEED' : connected ? 'AWAITING FEED' : 'NOT CONNECTED'}</span>
            <button type="button" className="deck-button palette-trigger" onClick={() => setPalette(true)}><Command size={14} /> Commands <kbd>K</kbd></button>
          </div>
        </div>
        <LayoutGroup>
          <div className="rail-wrap">
            <div className="tab-rail" role="tablist" aria-label="RISE DECK sections" ref={rail} onKeyDown={move}>
              {tabs.map((item, index) => (
                <button key={item.id} type="button" role="tab" id={'tab-' + item.id} aria-controls={'panel-' + item.id}
                  aria-selected={index === active} tabIndex={index === active ? 0 : -1} onClick={() => select(index)}>
                  {index === active && <motion.span className="tab-indicator" layoutId="deck-tab" transition={reduced ? { duration: 0 } : transition} />}
                  <span className="tab-text"><item.icon size={13} />{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        </LayoutGroup>
      </header>
      <main className="deck-main">
        <div className="breadcrumbs"><span>RISE DECK</span><ChevronRight size={12} /><span>{tab.label}</span></div>
        {notice && <p className={'deck-notice ' + (notice.error ? 'notice-error' : '')} role="status">{notice.message}</p>}
        <div className="panel-slot">
            <motion.div key={tab.id} role="tabpanel" id={'panel-' + tab.id} aria-labelledby={'tab-' + tab.id} tabIndex={0}
              className="panel-content"
              initial={{ x: reduced ? 0 : direction * 12, opacity: reduced ? 1 : 0.75 }} animate={{ x: 0, opacity: 1 }} transition={reduced ? { duration: 0 } : transition}>
              <TabView tab={tab} snapshot={snapshot} statuses={statuses} run={run} />
            </motion.div>
        </div>
      </main>
      {palette && <Palette close={() => setPalette(false)} select={(item) => select(tabs.indexOf(item))} run={run} />}
      {action && <ActionDialog action={action} close={() => setAction(null)} execute={execute} block={block} />}
    </div>
  );
}
