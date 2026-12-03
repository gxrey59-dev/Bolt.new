import { useEffect, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpRight, AudioLines, ChevronRight,
  CircleDot, Command, Gauge, Grip, Power, Radio, Settings2, ShieldCheck, Zap,
} from 'lucide-react';
import { pitRequest, usePitStore, type Job, type RadioAlert, type Run, type Status } from '@/lib/usePitStore';

const sample = JSON.stringify({ variables: 4, terms: [[0,0,-4],[1,1,-2],[0,1,8],[2,2,-1],[3,3,2]], locks: [[3,0]], targetEnergy: -4 }, null, 2);
const usd = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount / 100);
const usdc = (amount: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(amount / 1e6);
const date = (value: string | number) => {
  const point = new Date(value);
  return Number.isNaN(point.valueOf()) ? 'Time unavailable' : point.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
};
const cut = (value: string) => value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
const title = (value: string) => value.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const checkTone = (retained: number | null, required: number | null) => retained === null || !required ? 'neutral' : retained < required ? 'red' : 'green';
const tones = {
  green: 'border-emerald-400/30 bg-emerald-950/40 text-emerald-200',
  amber: 'border-amber-400/30 bg-amber-950/40 text-amber-200',
  red: 'border-red-400/30 bg-red-950/45 text-red-200',
  purple: 'border-violet-400/35 bg-violet-950/45 text-violet-200',
  neutral: 'border-zinc-700 bg-zinc-950 text-zinc-300',
};
const lamps = {
  green: 'bg-emerald-300 shadow-[0_0_8px_#34d399]',
  amber: 'bg-amber-300 shadow-[0_0_8px_#fbbf24]',
  red: 'bg-red-300 shadow-[0_0_8px_#f87171]',
  purple: 'bg-violet-300 shadow-[0_0_8px_#a78bfa]',
  neutral: 'bg-zinc-500',
};
type Tone = keyof typeof tones;
type Action = 'route' | 'stop' | 'resume' | 'pack' | 'dispute' | 'ack' | 'role-pause' | 'role-resume' | 'refresh' | 'export' | 'settings' | 'assign';
type Control = { id: Action; label: string; disabled?: boolean; description?: string; payload?: Record<string, unknown> };
type Receipt = Status['merchant'][number];
type StreamItem = { when:string; kind:'job'; item:Job } |
  { when:string; kind:'receipt'; item:Receipt } | { when:string; kind:'alert'; item:RadioAlert };

const actionStyle = 'inline-flex w-fit max-w-full items-center justify-center gap-2 rounded-md border border-zinc-700 bg-black px-3 py-2 text-left text-xs font-semibold text-zinc-100 transition hover:border-zinc-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-40';
const kicker = 'font-mono text-[10px] font-semibold uppercase tracking-[.17em] text-zinc-400';
const divider = 'border-zinc-800/90';
const storageSlot = 'rise-pit-route-retry-v1';
async function jobKey(job: unknown, fallback: { current: { fingerprint: string; key: string } | null }) {
  const encoded = new TextEncoder().encode(JSON.stringify(job));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
  const fingerprint = Array.from(hash, byte => byte.toString(16).padStart(2,'0')).join('');
  let remembered = fallback.current;
  try { remembered ??= JSON.parse(sessionStorage.getItem(storageSlot) ?? 'null'); } catch { /* memory fallback */ }
  if (remembered?.fingerprint === fingerprint && /^[0-9a-f-]{36}$/i.test(remembered.key)) return remembered.key;
  const next = {fingerprint,key:crypto.randomUUID()};
  fallback.current = next;
  try {sessionStorage.setItem(storageSlot,JSON.stringify(next));} catch { /* memory fallback */ }
  return next.key;
}
function clearJobKey(fallback: { current: { fingerprint: string; key: string } | null }) {
  fallback.current = null;
  try {sessionStorage.removeItem(storageSlot);} catch { /* memory fallback */ }
}
const zone = 'min-w-0 px-4 py-5 sm:px-5';
const jobTone = (job: Job): Tone => job.state === 'verified' ? 'green' : ['failed','disputed'].includes(job.state) ? 'red' : 'amber';
function constraintStatus(job: Job): string {
  if (job.retained !== null) return job.required ? `${job.retained}/${job.required} constraints` : 'No listed constraints';
  if (job.state === 'failed' || job.state === 'disputed') return 'No verification result';
  return job.required ? `Verification pending · ${job.required} locked constraints` : 'Verification pending';
}
function Lamp({tone}: {tone:Tone}) {
  return <span aria-hidden className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${lamps[tone]}`} />;
}
function Badge({tone, label}: {tone:Tone;label:string}) {
  return <span className={`inline-flex max-w-full items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] font-medium ${tones[tone]}`}><Lamp tone={tone} />{label}</span>;
}
function ZoneTitle({ icon: Icon, label, name }: {icon: typeof Radio; label: string; name: string}) {
  return <div className="flex items-center gap-3"><Icon size={16} className="shrink-0 text-zinc-300" />
    <div><p className={kicker}>{label}</p><h3 className="text-lg font-black tracking-tight text-zinc-100">{name}</h3></div>
  </div>;
}
function RunSheet({run}: {run: Run}) {
  return <>
    <div className="flex flex-wrap gap-1.5">
      <Badge tone={run.quantum ? 'purple' : 'neutral'} label={run.backend} />
      <Badge tone={checkTone(run.constraints.retained,run.constraints.required)} label={`Fixed bits ${run.constraints.retained}/${run.constraints.required}`} />
      <Badge tone={run.targetMet === false ? 'red' : run.targetMet ? 'green' : 'neutral'} label={run.targetMet === null ? 'No target' : run.targetMet ? 'Target met' : 'Target missed'} />
    </div>
    <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
      <div><dt className={kicker}>Energy</dt><dd className="mt-1 font-mono text-lg font-bold">{run.energy}</dd></div>
      <div><dt className={kicker}>Compute</dt><dd className="mt-1 font-mono text-lg font-bold">{run.latencyMs.toFixed(1)} ms</dd></div>
      <div><dt className={kicker}>Evaluations</dt><dd className="mt-1 font-mono">{run.evaluations.toLocaleString()}</dd></div>
      <div><dt className={kicker}>Quality</dt><dd className="mt-1">{run.optimalityProven ? 'Optimum proven' : 'Heuristic'}</dd></div>
    </dl>
  </>;
}
export default function PitLane({ onSignOut }: { onSignOut?: () => void } = {}) {
  const {status, stale, realtime, observedAt, refresh} = usePitStore();
  const operation = status?.operations;
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const inAction = useRef(false);
  const checkoutKey = useRef<string | null>(null);
  const routeKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const [agentId, setAgent] = useState<string | null>(null);
  const [jobId, setJob] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all'|'jobs'|'receipts'|'alerts'>('all');
  const [settings, setSettings] = useState(false);
  const [manual, setManual] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [text, setText] = useState(sample);
  const [dispute, setDispute] = useState<Job | null>(null);
  const [disputeText, setDisputeText] = useState('');
  const promptFocus = useRef<HTMLInputElement>(null);
  const consoleButton = useRef<HTMLButtonElement>(null);
  const disputeDialog = useRef<HTMLDialogElement>(null);
  const roles = operation?.roles ?? [];
  const selectedRole = roles.find(role => role.id === agentId);
  const jobs = (operation?.jobs ?? []).filter(job => !selectedRole || [job.buyerId, job.sellerId, job.verifierId].includes(selectedRole.id));
  const activeJob = jobs.find(job => job.id === jobId) ?? jobs[0];
  const run = !selectedRole ? status?.routerRuns[0]?.result : undefined;
  const messages = activeJob ? operation?.messages?.filter(note=>note.jobId === activeJob.id) ?? [] : [];
  const needsAttention = operation?.alerts.filter(a => !a.acknowledgedAt).length;
  const readOnly = busy || stale || !status;
  const stream: StreamItem[] = [
    ...(filter === 'all' || filter === 'jobs' ? jobs.map(item => ({ when:item.createdAt, kind:'job' as const, item })) : []),
    ...(!selectedRole && (filter === 'all' || filter === 'receipts') ? (status?.ledger?.merchantReceipts ?? status?.merchant ?? []).map(item => ({ when:item.settled_at || item.created_at, kind:'receipt' as const, item })) : []),
    ...(filter === 'all' || filter === 'alerts' ? (operation?.alerts ?? []).filter(a => !selectedRole || jobs.some(j => j.id === a.jobId))
      .map(item => ({ when:item.createdAt, kind:'alert' as const, item })) : []),
  ].sort((a,b) => Date.parse(b.when) - Date.parse(a.when)).slice(0, 24);

  const controls: Control[] = [
    { id:'stop', label:'Pause router', disabled:readOnly || status?.stopped, description:'Stops new QUBO work only' },
    { id:'resume', label:'Resume router', disabled:readOnly || !status?.stopped },
    { id:'route', label:'Run QUBO job', disabled:readOnly || status?.stopped || !status?.creditsAvailable, description:'Uses one router call' },
    { id:'pack', label:status?.pack ? `Buy ${status.pack.units} calls · ${usd(status.pack.amount)}` : 'Stripe pack not configured', disabled:readOnly || !status?.pack },
    { id:'role-pause', label:'Pause selected agent', disabled:readOnly || !selectedRole || selectedRole.paused, payload: { deviceId:selectedRole?.id } },
    { id:'role-resume', label:'Resume selected agent', disabled:readOnly || !selectedRole || !selectedRole.paused, payload: { deviceId:selectedRole?.id } },
    { id:'dispute', label:'Open dispute', disabled:readOnly || !activeJob || !['delivered','verified','failed'].includes(activeJob.state) },
    { id:'ack', label:'Acknowledge latest unacknowledged alert', disabled:readOnly || !operation?.alerts.some(a=>!a.acknowledgedAt),
      payload:{ alertId:operation?.alerts.find(a=>!a.acknowledgedAt)?.id } },
    { id:'refresh', label:'Refresh cockpit' },
    { id:'export', label:'Export dyno JSON', disabled:!run && !activeJob },
    { id:'settings', label:settings ? 'Close settings' : 'Show settings' },
    { id:'assign', label:assigning ? 'Close agent assignment' : 'Assign agent', disabled:readOnly || !operation },
  ];
  const control = (id: Action) => controls.find(entry => entry.id === id)!;
  const open = () => { setQuery(''); setPalette(true); };
  const close = () => { setPalette(false); consoleButton.current?.focus(); };

  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (disputeDialog.current?.open) return;
      event.preventDefault();
      setQuery('');
      setPalette(prev => !prev);
    };
    window.addEventListener('keydown', hotkey);
    return () => window.removeEventListener('keydown', hotkey);
  }, []);
  useEffect(() => { if (palette) promptFocus.current?.focus(); }, [palette]);
  useEffect(() => { if (dispute && !disputeDialog.current?.open) disputeDialog.current?.showModal(); }, [dispute]);

  async function command(entry: Control) {
    if (entry.disabled || inAction.current) return;
    if (palette) close();
    if (entry.id === 'settings') { setSettings(value => !value); return; }
    if (entry.id === 'assign' && !entry.payload) {setAssigning(value=>!value); return;}
    if (entry.id === 'refresh') { await refresh(true); return; }
    if (entry.id === 'dispute' && activeJob) { setDispute(activeJob); setDisputeText(''); return; }
    if (entry.id === 'export') {
      const data = { capturedAt: observedAt ? new Date(observedAt).toISOString() : null,
        routerRun: run ?? null, job: activeJob ?? null,
        recentProvenance: messages, verificationHistory: operation?.stats ?? null };
      const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
      const anchor = document.createElement('a');
      anchor.href = href; anchor.download = 'rise-dyno.json'; anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      return;
    }
    setMessage('');
    inAction.current = true;
    setBusy(true);
    try {
      if (entry.id === 'pack') {
        checkoutKey.current ??= crypto.randomUUID();
        const {url} = await pitRequest<{url:string}>({action:'pack',key:checkoutKey.current});
        const next = new URL(url);
        if (next.origin !== 'https://checkout.stripe.com' || next.username || next.password) throw new Error('Unexpected Stripe Checkout URL.');
        window.location.assign(next.toString());
      } else if (entry.id === 'route') {
        let job: unknown;
        try { job = JSON.parse(text); } catch { throw new Error('Enter valid job JSON in the dyno input.'); }
        const key = await jobKey(job, routeKey);
        await pitRequest({action:'route', job, key});
        clearJobKey(routeKey);
      } else if (entry.id === 'assign') {
        await pitRequest({action:'radio',op:'assign',...entry.payload});
        setAssigning(false);
      } else if (entry.id === 'ack') {
        await pitRequest({action:'radio', op:'ack_alert', ...entry.payload});
      } else if (entry.id === 'role-pause' || entry.id === 'role-resume') {
        await pitRequest({action:'radio', op:entry.id === 'role-pause' ? 'pause' : 'resume', ...entry.payload});
      } else if (entry.id === 'stop' || entry.id === 'resume') {
        await pitRequest({action:entry.id});
      }
      await refresh(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Command failed.');
    } finally {
      inAction.current = false;
      setBusy(false);
    }
  }

  async function openDispute() {
    if (!dispute || !disputeText.trim() || inAction.current || readOnly) return;
    setMessage(''); inAction.current = true; setBusy(true);
    try {
      await pitRequest({action:'radio',op:'dispute',jobId:dispute.id,message:disputeText.trim()});
      disputeDialog.current?.close();
      await refresh(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open dispute.');
    } finally { inAction.current = false; setBusy(false); }
  }
  function picked(role: string | null) {
    setAgent(prev => prev === role ? null : role);
    setJob(null);
  }

  return (
    <section aria-label="RISE Pit Lane" className="isolate min-w-0 overflow-visible rounded-none border-x border-b border-zinc-800 bg-[#070708] text-zinc-100 md:rounded-b-xl">
      <header className="sticky top-0 z-20 border-y border-zinc-700 bg-[#080809] shadow-[0_6px_20px_#0009]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 sm:px-5">
          <div className="min-w-0 shrink-0">
            <p className={kicker}>RISE / Operations cockpit</p>
            <h2 className="text-2xl font-black leading-none tracking-[-.06em] text-zinc-100 sm:text-3xl">Operations cockpit</h2>
          </div>
          <div aria-label="Kill bar" className="order-3 flex min-w-0 basis-full flex-wrap items-center gap-2 sm:order-none sm:flex-1 sm:basis-auto">
            <Badge tone={!status || stale ? 'neutral' : status.stopped ? 'red' : 'green'} label={!status || stale ? 'Status unavailable' : status.stopped ? 'Router stopped' : 'Router enabled'} />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" aria-label="Start router" title="Resumes QUBO router only; does not start trades or unlock merchant settlement"
                disabled={control('resume').disabled}
                onClick={() => void command(control('resume'))}
                className="relative inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-emerald-400/60 bg-gradient-to-b from-emerald-800 via-emerald-950 to-zinc-950 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-[.12em] text-emerald-100 shadow-[0_3px_0_#064e3b,0_0_12px_#10b98145,inset_0_1px_1px_#ffffff30] transition hover:border-emerald-300 hover:brightness-125 active:translate-y-0.5 active:shadow-[0_1px_0_#064e3b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none">
                <Power size={14} aria-hidden />{busy ? 'Working…' : !status || stale ? 'Start unavailable' : status.stopped ? 'Start router' : 'Router enabled'}
              </button>
              <button type="button" className={`${actionStyle} border-red-800/70 text-red-100`} disabled={control('stop').disabled}
                onClick={() => void command(control('stop'))}><Power size={13} />Pause router</button>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" ref={consoleButton} aria-expanded={palette} aria-controls="pit-commands" aria-keyshortcuts="Meta+K Control+K"
              onClick={palette ? close : open} className={actionStyle}><Command size={13} /><span className="hidden sm:inline">Command</span><kbd className="font-mono text-zinc-400">⌘K</kbd></button>
            <button type="button" aria-label="Cockpit settings" aria-expanded={settings} onClick={() => void command(control('settings'))} className={actionStyle}><Settings2 size={13} /></button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-zinc-900 px-4 py-2 font-mono text-[11px] text-zinc-400 sm:px-5">
          <span>Base payee <span className="text-zinc-200" title={status?.wallet ?? undefined}>{status?.wallet ? cut(status.wallet) : '—'}</span></span>
          <span>Outbound wallet spending off</span>
          <span className="ml-auto flex items-center gap-2"><Lamp tone={stale ? 'amber' : realtime ? 'green' : 'neutral'} />{stale ? 'Snapshot stale' : realtime ? 'Realtime link' : 'Periodic refresh'}{observedAt ? ` · ${date(observedAt)}` : ''}</span>
        </div>
        {palette && <div id="pit-commands" role="search" aria-label="Cockpit commands" className="absolute right-2 top-full mt-2 w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-zinc-700 bg-zinc-950 p-3 shadow-2xl sm:right-5">
          <input ref={promptFocus} value={query} onChange={ev=>setQuery(ev.target.value)} placeholder="Search commands"
            aria-label="Search commands" className="w-full rounded border border-zinc-700 bg-black px-3 py-2 text-sm"
            onKeyDown={ev=>{
              if (ev.key === 'Escape') close();
              if (ev.key === 'Enter') {
                const first = controls.find(item=>!item.disabled && item.label.toLowerCase().includes(query.toLowerCase()));
                if (first) void command(first);
              }
            }} />
          <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">
            {controls.filter(item => item.label.toLowerCase().includes(query.toLowerCase())).map(item=><li key={item.id}>
              <button type="button" onClick={() => void command(item)} disabled={item.disabled} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-800 disabled:text-zinc-600">
                <span>{item.label}{item.description && <small className="block text-zinc-400">{item.description}</small>}</span><ChevronRight size={13} />
              </button>
            </li>)}
          </ul>
          <button type="button" onClick={close} className="mt-2 text-xs text-zinc-400 underline">Close commands</button>
        </div>}
      </header>
      {settings && <div aria-label="Cockpit settings" className={`${zone} flex flex-wrap items-center gap-3 border-b ${divider} text-xs text-zinc-400`}>
        <span className={kicker}>Owner</span>
        <span className="break-all font-mono text-zinc-200">{status?.wallet ?? 'Payee unavailable'}</span>
        <span>Receiving address only. No wallet access or spend-limit policy is editable here.</span>
        <a href="#overview" className={`${actionStyle} ml-auto`}>Workspace overview</a>
        {onSignOut && <button type="button" onClick={onSignOut} className={actionStyle}>Sign out</button>}
        <button type="button" className={actionStyle} onClick={() => void command(control('settings'))}>Close settings</button>
      </div>}
      {(message || stale) && <p role="alert" className="border-b border-amber-900/70 px-4 py-2 text-sm text-amber-200">{message || 'Refresh failed. Values on screen are from the last successful read.'}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(12rem,.62fr)_minmax(0,1.45fr)_minmax(0,.95fr)]">
        <section className={`${zone} border-b ${divider} lg:border-b-0 lg:border-r`} aria-label="Fleet">
          <ZoneTitle icon={Grip} label="01 / Radios" name="Fleet" />
          <div className="mt-4 flex flex-wrap gap-2 lg:block lg:space-y-1">
            <button type="button" aria-pressed={!selectedRole} onClick={() => picked(null)} className="flex items-center gap-2 rounded border border-zinc-800 px-2.5 py-2 text-left text-xs text-zinc-300 aria-pressed:border-zinc-400 aria-pressed:text-white lg:w-full">
              <AudioLines size={13} /> All feeds
            </button>
            {roles.map(role=><button key={role.id} type="button" aria-pressed={selectedRole?.id === role.id} onClick={() => picked(role.id)}
              className="flex min-w-0 items-center gap-2 rounded border border-zinc-800 px-2.5 py-2 text-left text-xs text-zinc-300 aria-pressed:border-zinc-400 aria-pressed:text-white lg:w-full">
              <Lamp tone={role.paused ? 'red' : 'neutral'} /><span className="break-words">{role.label}</span><ChevronRight size={12} className="ml-auto shrink-0" />
            </button>)}
          </div>
          {!roles.length && <p className="mt-3 text-xs text-zinc-400">{operation ? 'No operational agents are registered.' : 'Agent status not available.'}</p>}
          {selectedRole && <div className="mt-4 space-y-3 border-t border-zinc-800 pt-3">
            <p className="text-sm font-semibold">{selectedRole.label}</p>
            <Badge tone={selectedRole.paused ? 'red' : 'neutral'} label={selectedRole.paused ? 'Paused' : 'Configured'} />
            <p className="text-xs text-zinc-400">{title(selectedRole.role)} · queue ceiling {selectedRole.maxQueue}</p>
            {selectedRole.maxQuoteMinor !== undefined && <p className="text-xs text-zinc-400">Quote ceiling {usdc(selectedRole.maxQuoteMinor)} USDC, not wallet spending</p>}
            <button type="button" disabled={control(selectedRole.paused ? 'role-resume' : 'role-pause').disabled}
              onClick={() => void command(control(selectedRole.paused ? 'role-resume' : 'role-pause'))} className={actionStyle}>
              {selectedRole.paused ? 'Resume agent' : 'Pause agent'}
            </button>
          </div>}
          {operation && <div className="mt-4 space-y-3">
            <button type="button" aria-expanded={assigning} disabled={control('assign').disabled} onClick={()=>void command(control('assign'))} className={actionStyle}>{control('assign').label}</button>
            {assigning && <form className="space-y-2 text-xs" onSubmit={ev=>{
              ev.preventDefault();
              const input = new FormData(ev.currentTarget);
              void command({...control('assign'),payload:{
                userId:String(input.get('userId') ?? '').trim(),
                label:String(input.get('label') ?? '').trim(),role:input.get('role'),
                maxQueue:Number(input.get('maxQueue')),maxQuoteMinor:Number(input.get('maxQuoteMinor')),
              }});
            }}>
              <p className="text-zinc-400">Assign an existing non-operator principal. No new wallet or credentials are created.</p>
              <label className="block space-y-1">Agent account ID
                <input name="userId" required pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}" maxLength={36}
                  className="block w-full rounded border border-zinc-700 bg-black px-2 py-1.5 font-mono" /></label>
              <label className="block space-y-1">Display name
                <input name="label" required maxLength={60} className="block w-full rounded border border-zinc-700 bg-black px-2 py-1.5" /></label>
              <label className="block space-y-1">Role
                <select name="role" defaultValue="seller" className="block w-full rounded border border-zinc-700 bg-black px-2 py-1.5">
                  <option value="buyer">Buyer</option><option value="seller">Seller</option><option value="verifier">Verifier</option><option value="scout">Scout</option><option value="settlement">Settlement observer</option>
                </select></label>
              <label className="block space-y-1">Queue ceiling
                <input name="maxQueue" type="number" min={1} max={64} required defaultValue={12} className="block w-full rounded border border-zinc-700 bg-black px-2 py-1.5" /></label>
              <label className="block space-y-1">Quote ceiling (atomic USDC)
                <input name="maxQuoteMinor" type="number" min={0} max={1_000_000} required defaultValue={0} className="block w-full rounded border border-zinc-700 bg-black px-2 py-1.5" /></label>
              <button type="submit" disabled={control('assign').disabled} className={actionStyle}>Save assignment</button>
            </form>}
          </div>}
          <div className="mt-5 border-t border-zinc-800 pt-3">
            <p className={kicker}>Pit radio</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-2 text-sm"><span className="font-mono text-lg font-semibold">{needsAttention ?? '—'}</span> <span className="text-zinc-400">open alerts</span></p>
            <p className="text-xs text-zinc-500">In-app inbox. External pager not connected.</p>
          </div>
        </section>

        <section className={`${zone} border-b ${divider} lg:border-b-0 lg:border-r`} aria-label="Live Stream">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ZoneTitle icon={Activity} label="02 / Center gauge" name="Live Stream" />
            {needsAttention ? <Badge tone="red" label={`${needsAttention} need attention`} /> : null}
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Filter feed">
            {(['all','jobs','receipts','alerts'] as const).map(kind=><button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)}
              className="rounded border border-transparent px-2 py-1 text-xs text-zinc-400 hover:text-white aria-pressed:border-zinc-700 aria-pressed:text-zinc-100">{title(kind)}</button>)}
          </div>
          <div className="mt-3 max-h-[29rem] min-h-28 overflow-y-auto border-t border-zinc-800">
            {!stream.length && <p className="py-4 text-sm text-zinc-400">{!status ? 'Waiting for the first live snapshot.' : selectedRole ? 'No matching entries for this agent.' : filter === 'receipts' || (!operation && filter === 'all') ? 'No merchant receipts recorded.' : 'No matching activity recorded.'}</p>}
            {stream.map(entry => {
              if (entry.kind === 'receipt') {
                const row=entry.item;
                return <div key={`receipt-${row.transaction_hash ?? 'pending'}-${row.created_at}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-900 py-2.5">
                  <div><Badge tone={row.settled_at ? 'green' : 'amber'} label={row.settled_at ? 'Transfer verified' : 'Awaiting verification'} />
                    <p className="mt-1 text-xs text-zinc-400">{date(entry.when)} · {row.origin === 'internal_proof' ? 'Internal proof, not external revenue' : 'Buyer origin unclassified'} · payment, not escrow</p></div>
                  <div className="text-right">
                    <p className="font-mono text-sm">{usdc(row.amount_minor)} USDC</p>
                    {row.transaction_hash && /^0x[0-9a-f]{64}$/i.test(row.transaction_hash) && <a href={`https://basescan.org/tx/${row.transaction_hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-zinc-300 underline">Receipt <ArrowUpRight size={12} /></a>}
                  </div>
                </div>;
              }
              if (entry.kind === 'alert') {
                const alert=entry.item;
                return <div key={`alert-${alert.id}`} className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-900 py-2.5">
                  <div className="min-w-0 flex-1">
                    <Badge tone={alert.acknowledgedAt ? 'neutral' : 'red'} label={alert.acknowledgedAt ? 'Acknowledged alert' : title(alert.kind)} />
                    <p className="mt-1 break-words text-sm">{alert.message}</p>
                    <p className="text-xs text-zinc-400">{date(entry.when)}</p>
                  </div>
                  {!alert.acknowledgedAt && <button type="button" disabled={readOnly} onClick={() => void command({...control('ack'), disabled:readOnly, payload:{alertId:alert.id}})} className={actionStyle}>Acknowledge</button>}
                </div>;
              }
              const job=entry.item;
              return <button type="button" key={`job-${job.id}`} aria-pressed={activeJob?.id === job.id} onClick={() => setJob(job.id)} className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-900 py-2.5 text-left hover:bg-zinc-900/70">
                <div className="min-w-0"><Badge tone={jobTone(job)} label={title(job.state)} /><p className="mt-1 font-mono text-xs text-zinc-400">{cut(job.id)} · {date(entry.when)}</p></div>
                <span className="font-mono text-xs text-zinc-300">{constraintStatus(job)} <ChevronRight size={13} className="inline-block" /></span>
              </button>;
            })}
          </div>
        </section>

        <section className={zone} aria-label="Dyno Sheet">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ZoneTitle icon={Gauge} label="03 / Verification" name="Dyno Sheet" />
            <button type="button" disabled={control('export').disabled} onClick={() => void command(control('export'))} className={actionStyle}><ArrowDownToLine size={12} /> Export</button>
          </div>
          {activeJob ? <div className="mt-4 space-y-2 border-t border-zinc-800 pt-3">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={jobTone(activeJob)} label={title(activeJob.state)} />
              <Badge tone={checkTone(activeJob.retained,activeJob.required)} label={activeJob.required === null || activeJob.retained === null
                ? 'No verification result' : `Constraints ${activeJob.retained}/${activeJob.required}`} />
            </div>
            <p className="font-mono text-xs text-zinc-300">Terms {cut(activeJob.termsHash)} · deadline {date(activeJob.deadline)}</p>
            {!!messages.length && <details className="text-sm">
              <summary className="cursor-pointer text-zinc-300">Recent negotiation log</summary>
              <ul className="mt-2 space-y-2">{messages.map(note=><li key={note.id} className="min-w-0 break-words text-xs text-zinc-400">
                <span className="font-mono text-zinc-300">{title(note.kind)} · {date(note.createdAt)}</span>
                <p title={note.speaker}>Actor {cut(note.speaker)} · <span title={note.hash}>Hash {cut(note.hash)}</span></p>
                <pre className="whitespace-pre-wrap break-all font-mono">{JSON.stringify(note.payload, null, 2)}</pre>
              </li>)}</ul>
            </details>}
            <button type="button" disabled={control('dispute').disabled} onClick={() => void command(control('dispute'))} className={actionStyle}>
              <AlertTriangle size={12} /> Open dispute
            </button>
          </div> : !run && <p className="mt-4 border-t border-zinc-800 pt-3 text-sm text-zinc-400">No verification results in this view. Nothing is inferred from pending jobs.</p>}
          {run && <div className="mt-4 border-t border-zinc-800 pt-3"><RunSheet run={run} /></div>}
          {operation && !selectedRole && <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-zinc-800 pt-3 text-xs">
            <div><dt className={kicker}>Verified</dt><dd className="mt-1 font-mono text-lg">{operation.stats.verified}</dd></div>
            <div><dt className={kicker}>Failed</dt><dd className="mt-1 font-mono text-lg">{operation.stats.failed}</dd></div>
            <div><dt className={kicker}>Disputed</dt><dd className="mt-1 font-mono text-lg">{operation.stats.disputed}</dd></div>
          </dl>}
          {operation && !selectedRole && operation.stats.constraintsRequired > 0 && <p className="mt-2 text-xs text-zinc-400">
            {operation.stats.constraintsRetained}/{operation.stats.constraintsRequired} constraints retained in recorded jobs
          </p>}
          <div className="mt-4 border-t border-zinc-800 pt-3">
            <button type="button" aria-expanded={manual} onClick={()=>setManual(value=>!value)} className="font-mono text-xs text-zinc-300 underline">QUBO input</button>
            {manual && <div className="mt-2 space-y-2">
              <p className="text-xs text-zinc-400">Local exact search or simulated annealing. Example input is editable and not a result.</p>
              <label className="block space-y-1 text-xs"><span>Job JSON</span><textarea value={text} onChange={ev=>setText(ev.target.value)} rows={6} maxLength={14000}
                spellCheck={false} className="w-full rounded-md border border-zinc-800 bg-black p-2 font-mono text-xs" /></label>
              <button type="button" disabled={control('route').disabled} onClick={() => void command(control('route'))} className={actionStyle}>Run job</button>
            </div>}
          </div>
        </section>
      </div>

      <section aria-label="Throttle" className={`${zone} flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t ${divider}`}>
        <ZoneTitle icon={Zap} label="04 / Billing controls" name="Throttle" />
        <div className="min-w-0">
          <p className="text-xs font-medium text-zinc-300"><span className="mr-2 font-mono text-xl font-black text-white">{status?.creditsAvailable ?? '—'}</span>router calls left</p>
          <p className="text-xs text-zinc-400">{status ? `${status.paidPackUnits} paid credit units · ${status.revokedPacks} revoked packs` : 'Billing status unavailable'}</p>
        </div>
        {status?.ledger && <div className="space-y-1">
          <p className={kicker}>Recorded receipts, gross</p>
          <p className="font-mono text-xs text-zinc-300">{usdc(status.ledger.baseConfirmedMinor)} USDC all receipts · {usd(status.ledger.stripePackGrossCents)} credit packs</p>
          {typeof status.ledger.baseInternalProofMinor === 'number' && typeof status.ledger.baseUnclassifiedMinor === 'number' &&
            <p className="text-xs text-zinc-400">{usdc(status.ledger.baseInternalProofMinor)} USDC internal proof · {usdc(status.ledger.baseUnclassifiedMinor)} USDC buyer origin unclassified</p>}
        </div>}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button type="button" disabled={control('pack').disabled} onClick={() => void command(control('pack'))} className={actionStyle}><CircleDot size={12} />{control('pack').label}</button>
          {status?.pack && <span className="text-xs text-zinc-400">Plus applicable tax. Checkout shows the total.</span>}
          <span className="text-xs text-zinc-400">Overage and auto-top-up off</span>
          {!!status?.revokedPacks && <Badge tone="red" label="Pack reversal recorded" />}
        </div>
      </section>
      <footer className="flex flex-wrap items-center gap-3 border-t border-zinc-900 px-4 py-2 text-[11px] text-zinc-500 sm:px-5">
        <ShieldCheck size={13} /> One operator snapshot · Escrow, outbound spending, and marketplace payouts are not enabled here
      </footer>

      <dialog ref={disputeDialog} onClose={()=>{setDispute(null);setDisputeText('');}} className="w-[min(25rem,calc(100vw-2rem))] rounded-md border border-zinc-700 bg-zinc-950 p-4 text-zinc-100 backdrop:bg-black/80">
        <form onSubmit={ev=>{ev.preventDefault(); void openDispute();}} className="space-y-3">
          <h3 className="font-bold">Open internal dispute</h3>
          <p className="text-xs text-zinc-400">This records a dispute on the job and alerts the operator. It does not move or refund funds.</p>
          {message && <p role="alert" className="text-xs text-amber-200">{message}</p>}
          <label className="block space-y-1 text-sm"><span>Reason</span><textarea rows={3} maxLength={500} required value={disputeText}
            onChange={ev=>setDisputeText(ev.target.value)} className="w-full rounded-md border border-zinc-800 bg-black p-2" /></label>
          <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy || !disputeText.trim()} className={`${actionStyle} border-red-700 text-red-200`}>Record dispute</button>
            <button type="button" disabled={busy} onClick={()=>disputeDialog.current?.close()} className={actionStyle}>Cancel</button></div>
        </form>
      </dialog>
    </section>
  );
}
