import { useCallback, useRef, useState } from 'react';
import { operatorFetch } from '@/lib/operatorAuth';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

type Run = { backend: string; energy: number; evaluations: number; latencyMs: number; targetMet: boolean | null;
  optimalityProven: boolean; quantum: boolean; constraints: { retained: number; required: number } };
type Status = { stopped: boolean; wallet: string | null; paidPackUnits: number; creditsAvailable: number; revokedPacks: number;
  pack: { amount: number; units: number } | null; routerRuns: { id: number; at: string; result: Run }[];
  merchant: { created_at: string; settled_at: string | null; transaction_hash: string | null; amount_minor: number }[] };
const sample = JSON.stringify({ variables: 4, terms: [[0,0,-4],[1,1,-2],[0,1,8],[2,2,-1],[3,3,2]], locks: [[3,0]], targetEnergy: -4 }, null, 2);
const money = (minor:number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(minor/100);
const skins = {
  green:'border-emerald-400/40 bg-emerald-950/50 text-emerald-200',
  amber:'border-amber-400/40 bg-amber-950/50 text-amber-200',
  red:'border-red-400/40 bg-red-950/50 text-red-200',
  purple:'border-violet-400/40 bg-violet-950/50 text-violet-200',
  neutral:'border-zinc-700 bg-black text-zinc-300',
};
function Badge({tone, label}:{tone:keyof typeof skins;label:string}) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${skins[tone]}`}>{label}</span>;
}
async function api<T>(input?: unknown): Promise<T> {
  const res = await operatorFetch('nitrous', input ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)} : {cache:'no-store'});
  const data = await res.json();
  if (!res.ok) throw Error(data.error ?? 'Pit lane unavailable');
  return data;
}
export default function PitLane() {
  const [status,setStatus] = useState<Status|null>(null);
  const [message,setMessage] = useState('');
  const [stale,setStale] = useState(false);
  const [busy,setBusy] = useState(false);
  const [text,setText] = useState(sample);
  const checkoutKey = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try { setStatus(await api<Status>()); setStale(false); } catch { setStale(true); }
  },[]);
  useVisibilityPolling(refresh,8000);

  async function action(kind: 'route' | 'stop' | 'resume' | 'pack') {
    if (busy) return;
    let job: unknown;
    if (kind === 'route') {
      try { job = JSON.parse(text); } catch { setMessage('Enter valid job JSON.'); return; }
    }
    setMessage('');
    setBusy(true);
    try {
      if (kind === 'pack') {
        checkoutKey.current ??= crypto.randomUUID();
        const {url} = await api<{url:string}>({action:kind,key:checkoutKey.current});
        const next = new URL(url);
        if (next.origin !== 'https://checkout.stripe.com' || next.username || next.password) throw Error('Unexpected Stripe Checkout URL.');
        window.location.assign(next.toString());
        return;
      }
      await api({action:kind,job});
      await refresh();
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  const run = status?.routerRuns[0]?.result;
  return (
    <section className="space-y-5 rounded-3xl border border-zinc-700 bg-[#070709] p-4 text-zinc-100 sm:p-7">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 pb-4">
        <div><p className="text-xs font-bold uppercase tracking-[.25em] text-zinc-400">RISE / 01</p><h2 className="text-3xl font-black tracking-tight">Pit Lane</h2></div>
        <Badge tone={!status || stale ? 'neutral' : status.stopped ? 'red' : 'green'}
          label={!status || stale ? 'Status unavailable' : status.stopped ? 'Router stopped' : 'Router enabled'} />
      </header>
      {(message || stale) && <p role="alert" className="text-sm text-amber-200">{message || 'Could not refresh. Any visible data is from the last successful read.'}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-2xl border border-zinc-800 bg-black p-4">
          <h3 className="font-bold">Nitrous credits</h3>
          <p className="text-2xl font-black">{status?.creditsAvailable ?? '—'} <span className="text-sm font-normal text-zinc-400">router calls left</span></p>
          <p className="text-sm text-zinc-400">{status ? `Paid credit units: ${status.paidPackUnits}. Revoked packs: ${status.revokedPacks}.` : 'Loading billing status…'}
            {' '}Metered overage and auto-topup are off.</p>
          {!!status?.revokedPacks && <Badge tone="red" label="Refund, dispute, or risk reversal recorded" />}
          <button disabled={busy || stale || !status?.pack} onClick={() => void action('pack')} className="rounded-xl border border-zinc-600 px-3 py-2 text-sm disabled:opacity-40">
            {status?.pack ? `Buy ${status.pack.units} calls · ${money(status.pack.amount)}` : 'Stripe pack not configured'}
          </button>
        </section>
        <section className="space-y-3 rounded-2xl border border-zinc-800 bg-black p-4">
          <h3 className="font-bold">Owner controls</h3>
          <p className="break-all font-mono text-xs text-zinc-300">{status?.wallet ?? '—'}</p>
          <p className="text-sm text-zinc-400">Base merchant payee. No outbound wallet spending from this console.</p>
          <button disabled={busy || stale || !status} onClick={() => void action(status?.stopped ? 'resume' : 'stop')} className="rounded-xl border border-red-500/50 px-3 py-2 text-sm text-red-200 disabled:opacity-40">
            {status?.stopped ? 'Resume router' : 'Stop router'}
          </button>
        </section>
      </div>
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-black p-4">
        <h3 className="font-bold">QUBO dyno</h3>
        <p className="text-sm text-zinc-400">Exact CPU search or CPU simulated annealing. One credit per recorded job.</p>
        <label className="block space-y-1 text-sm"><span>Job JSON</span><textarea value={text} onChange={e=>setText(e.target.value)} rows={9} maxLength={14000}
          spellCheck={false} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs" /></label>
        <button disabled={busy || stale || !status || status.stopped || status.creditsAvailable < 1} onClick={() => void action('route')}
          className="rounded-xl border border-zinc-500 px-3 py-2 text-sm disabled:opacity-40">Run job</button>
        {run && <div className="flex flex-wrap gap-2" aria-live="polite">
          <Badge tone={run.quantum ? 'purple':'neutral'} label={run.backend} />
          <Badge tone={run.constraints.retained !== run.constraints.required ? 'red' : 'green'} label={`Fixed bits retained ${run.constraints.retained}/${run.constraints.required}`} />
          <Badge tone={run.targetMet === false ? 'red' : run.targetMet ? 'green' : 'neutral'} label={run.targetMet === null ? 'No energy target' : run.targetMet ? 'Target met' : 'Target missed'} />
          <Badge tone="neutral" label={`Energy ${run.energy} · ${run.evaluations} evaluations · ${run.latencyMs.toFixed(1)} ms`} />
          <Badge tone="neutral" label={run.optimalityProven ? 'Optimum proven' : 'Heuristic · optimum not proven'} />
        </div>}
      </section>
      <section className="space-y-3 rounded-2xl border border-zinc-800 bg-black p-4">
        <h3 className="font-bold">Merchant receipt feed</h3>
        <p className="text-xs text-zinc-400">Refreshes every eight seconds while visible. Pending does not mean escrow.</p>
        {status?.merchant.length === 0 && <p className="text-sm text-zinc-400">No merchant receipts recorded.</p>}
        {status?.merchant.map((row,i) => <div key={row.transaction_hash ?? `${row.created_at}-${i}`} className="flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-2 text-sm">
          <Badge tone={row.settled_at ? 'green' : 'amber'} label={row.settled_at ? 'Transfer verified' : 'Awaiting verification'} />
          <span>{row.amount_minor / 1e6} USDC</span>
          {row.transaction_hash && <a className="underline" href={`https://basescan.org/tx/${row.transaction_hash}`} target="_blank" rel="noreferrer">Receipt</a>}
        </div>)}
      </section>
    </section>
  );
}
