import { useCallback, useRef, useState } from 'react';
import { Activity, ArrowDownToLine, ArrowRight, BarChart3, CheckCircle2, Clock3, Radio, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { operatorFetch } from '@/lib/operatorAuth';
import { fetchLivePrices } from '@/lib/engine';
import { supabase } from '@/lib/supabase';
import type { TabId } from '@/lib/types';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import { displayAuditMessage, verifiedTradingMode } from '@/lib/auditDisplay';

interface FeedConfig { paperMode: boolean; killSwitch: boolean }
interface Position { is_live: boolean; symbol: string }
interface Audit { id: string; event_type: string; message: string; created_at: string }
interface Heartbeat { checkedAt: string; scanned: number; halted: boolean }
interface Quote { symbol: string; price: number; change: number }
interface Snapshot {
  config: FeedConfig | null; positions: Position[] | null; audit: Audit[] | null;
  heartbeat: Heartbeat | null; quotes: Quote[] | null; errors: string[]; checkedAt: string;
}

async function readFeed(path: string): Promise<unknown> {
  const response = await operatorFetch(`binance-feed/${path}`, { signal: AbortSignal.timeout(12_000), cache: 'no-store' });
  if (!response.ok) throw new Error(`${path} is unavailable (HTTP ${response.status}).`);
  return response.json();
}

async function readHeartbeat(): Promise<Heartbeat | null> {
  const { data, error } = await supabase.rpc('rise_scanner_heartbeat').abortSignal(AbortSignal.timeout(12000));
  if (error) throw error;
  if (data === null) return null;
  if (typeof data.checkedAt !== 'string' || !Number.isFinite(Date.parse(data.checkedAt)) ||
      !Number.isInteger(data.scanned) || data.scanned < 0 || typeof data.halted !== 'boolean') {
    throw new Error('Scanner status is malformed.');
  }
  return data;
}

function clock(value: string) {
  return new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function Overview({ operator, onNavigate }: { operator: boolean; onNavigate: (tab: TabId) => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const lastSnapshot = useRef<Snapshot | null>(null);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const fresh: Snapshot = { config: null, positions: null, audit: null, heartbeat: null, quotes: null, ...lastSnapshot.current, errors: [], checkedAt: new Date().toISOString() };
      const collect = async (field: 'config' | 'positions' | 'audit' | 'heartbeat' | 'quotes', read: () => Promise<void>, failure: string) => {
        try { await read(); } catch { fresh.errors.push(failure); fresh[field] = null; }
        setSnapshot({ ...fresh, errors: [...fresh.errors], checkedAt: new Date().toISOString() });
      };
      await Promise.all([
        collect('config', async () => {
          const value = await readFeed('config') as FeedConfig | null;
          if (typeof value?.paperMode !== 'boolean' || typeof value.killSwitch !== 'boolean') throw new Error();
          fresh.config = value;
        }, 'Trading configuration could not be verified.'),
        collect('positions', async () => {
          const value = await readFeed('positions') as { openPositions?: Position[] } | null;
          if (!Array.isArray(value?.openPositions)) throw new Error();
          fresh.positions = value.openPositions;
        }, 'Recorded positions could not be refreshed.'),
        collect('audit', async () => {
          const value = await readFeed('dashboard-data') as { audit?: Audit[] } | null;
          if (!Array.isArray(value?.audit)) throw new Error();
          fresh.audit = value.audit;
        }, 'Scanner activity could not be refreshed.'),
        collect('heartbeat', async () => { fresh.heartbeat = await readHeartbeat(); }, 'Scanner heartbeat could not be refreshed.'),
        collect('quotes', async () => { fresh.quotes = await fetchLivePrices(); }, 'Live quotes could not be refreshed.'),
      ]);
      lastSnapshot.current = { ...fresh, errors: [...fresh.errors] };
    } finally { setLoading(false); inFlight.current = false; }
  }, []);
  useVisibilityPolling(refresh, 30_000);

  const scan = snapshot?.audit?.find(event => event.event_type === 'strategy_scan');
  const heartbeat = snapshot?.heartbeat;
  const scanAge = heartbeat ? Date.now() - new Date(heartbeat.checkedAt).getTime() : Infinity;
  const scannerFresh = Number.isFinite(scanAge) && scanAge >= 0 && scanAge < 120_000;
  const open = snapshot?.positions?.filter(position => position.is_live === true);
  const mode = verifiedTradingMode(snapshot?.config ?? null);
  const cards = [
    { icon: Wallet, label: 'Recorded live positions', value: open ? String(open.length) : '—', detail: 'Reconcile against exchange holdings in Live Execution.' },
    { icon: Radio, label: 'Strategy scanner', value: scannerFresh ? heartbeat?.halted ? 'Halted' : 'Reporting' : heartbeat ? 'Stale' : 'Unverified', detail: heartbeat ? `${heartbeat.scanned} pairs checked · ${clock(heartbeat.checkedAt)}` : 'No recent scanner response has been verified.' },
    { icon: Activity, label: 'Trading mode', value: mode, detail: mode === 'Execution disabled' ? 'The paper-only source guard blocks live execution.' : mode === 'Halted' ? 'The kill switch is active.' : 'Mode is read from the trading service.' },
    { icon: ShieldCheck, label: 'Your access', value: operator ? 'Operator' : 'Viewer', detail: operator ? 'Exchange balances and account controls are available.' : 'Sign in to verify exchange holdings and manage operations.' },
  ];
  return <section className="space-y-6">
    <div className="relative overflow-hidden rounded-3xl border border-cyan-400/20 bg-gradient-to-br from-cyan-950/60 via-zinc-900 to-zinc-950 p-6 sm:p-10">
      <div className="pointer-events-none absolute -right-10 -top-20 h-80 w-80 rounded-full border border-cyan-400/10 bg-cyan-500/5" />
      <div className="relative grid gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <div>
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.25em] text-cyan-300">Your revenue workspace</p>
          <h2 className="max-w-xl text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">Every position.<br />Every payment.<br /><span className="text-cyan-300">A clearer picture.</span></h2>
          <p className="mt-5 max-w-lg text-sm leading-6 text-zinc-400">Follow trading activity, reconcile exchange holdings, and manage your paid products from one workspace.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            {operator && <button type="button" onClick={() => onNavigate('live')} className="flex min-h-11 items-center gap-2 rounded-xl border border-emerald-400/60 px-5 text-sm font-semibold text-emerald-200 hover:bg-emerald-400/10">OEM Start Trades <ArrowRight className="h-4 w-4" /></button>}
            <button onClick={() => onNavigate('execution')} className="flex min-h-11 items-center gap-2 rounded-xl bg-cyan-300 px-5 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-200">Open Live Execution <ArrowRight className="h-4 w-4" /></button>
            <button onClick={() => onNavigate('revenue')} className="min-h-11 rounded-xl border border-zinc-600 px-5 text-sm font-medium text-zinc-200 hover:bg-white/5">Review revenue</button>
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-black/25 p-5">
          <div className="flex items-center justify-between gap-4"><p className="text-sm font-semibold text-zinc-200">Operational snapshot</p><button aria-label="Refresh overview" disabled={loading} onClick={() => void refresh()} className="rounded-lg p-2 text-zinc-400 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button></div>
          <p className="mt-1 text-xs text-zinc-500">{snapshot ? `Checked ${clock(snapshot.checkedAt)}` : 'Connecting to your services…'}</p>
          <div className="mt-5 space-y-4">
            {[['Position records', snapshot?.positions !== null && snapshot !== null], ['Scanner heartbeat', scannerFresh], ['Market quotes', Boolean(snapshot?.quotes?.length)], ['Trading configuration', Boolean(snapshot?.config)]].map(([label, available]) => <div key={String(label)} className="flex items-center justify-between gap-3 text-sm"><span className="text-zinc-400">{label}</span><span className={`flex items-center gap-1.5 text-xs ${available ? 'text-emerald-300' : 'text-amber-300'}`}>{available ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock3 className="h-3.5 w-3.5" />}{available ? 'Available' : 'Unverified'}</span></div>)}
          </div>
          <p className="mt-5 border-t border-white/10 pt-4 text-xs leading-5 text-zinc-500">Recorded positions describe the app’s ledger. Exchange balances and filled orders establish what you actually hold.</p>
        </div>
      </div>
    </div>
    {Boolean(snapshot?.errors.length) && <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-5 py-4 text-sm text-amber-200">{snapshot?.errors.join(' ')} Use refresh to try again.</div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(card => <div key={card.label} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5"><card.icon className="mb-4 h-5 w-5 text-cyan-300" /><p className="text-xs text-zinc-400">{card.label}</p><p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100">{card.value}</p><p className="mt-3 text-xs leading-5 text-zinc-500">{card.detail}</p></div>)}</div>
    {snapshot?.quotes && <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <h3 className="text-sm font-semibold text-zinc-200">Live Binance.US quotes</h3>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">{snapshot.quotes.map(quote => <div key={quote.symbol}>
        <p className="text-xs text-zinc-400">{quote.symbol}</p>
        <p className="mt-1 font-mono text-sm text-zinc-100">{quote.price.toLocaleString(undefined, {maximumSignificantDigits: 8})}</p>
        <p className={quote.change < 0 ? 'text-xs text-rose-300' : 'text-xs text-emerald-300'}>{quote.change.toFixed(2)}% · 24h</p>
      </div>)}</div>
    </div>}
    <div className="grid gap-4 lg:grid-cols-3">{[
      { tab: 'signals-pro' as const, icon: Radio, title: 'Signals Pro', text: 'Manage subscriptions and access to paid signals.', action: 'View subscriptions' },
      { tab: 'revenue' as const, icon: BarChart3, title: 'Revenue reporting', text: 'Separate verified P&L, book estimates, and business targets.', action: 'Open reporting' },
      { tab: 'operations' as const, icon: ArrowDownToLine, title: 'Account operations', text: 'Review exchange connectivity, execution controls, and activity.', action: 'Review operations' },
    ].map(item => <button key={item.tab} onClick={() => onNavigate(item.tab)} className="group rounded-2xl border border-zinc-800 bg-zinc-900/30 p-6 text-left transition hover:border-cyan-500/40 hover:bg-zinc-900"><item.icon className="h-5 w-5 text-zinc-400 group-hover:text-cyan-300" /><h3 className="mt-4 text-base font-semibold text-zinc-200">{item.title}</h3><p className="mt-2 text-sm leading-6 text-zinc-500">{item.text}</p><span className="mt-5 flex items-center gap-2 text-xs font-semibold text-cyan-300">{item.action}<ArrowRight className="h-3.5 w-3.5" /></span></button>)}</div>
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/30 p-5"><h3 className="text-sm font-semibold text-zinc-200">Latest strategy signal activity</h3><p className="mt-3 text-sm leading-6 text-zinc-400">{scan ? displayAuditMessage(scan.message) : 'No recent strategy signal was recorded.'}</p>{scan && <p className="mt-2 text-xs text-zinc-500">{clock(scan.created_at)} · Strategy service audit log · historical execution text is unverified</p>}</div>
  </section>;
}
