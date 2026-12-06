import { useState, useCallback } from 'react';
import { Send, AlertTriangle, CheckCircle2, XCircle, Radio, RefreshCw, Coins } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import { operatorFetch } from '@/lib/operatorAuth';
import type { Collection, CollectionRoute } from '@/lib/types';
import { planBaseUsdcSweep, type BaseUsdcSweepPlan } from '@/lib/revenueSweepPlan';

export default function RevenueSweepPanel() {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [routes, setRoutes] = useState<CollectionRoute[]>([]);
  const [usdtBalance, setUsdtBalance] = useState<number | null>(null);
  const [nonUsdtBalances, setNonUsdtBalances] = useState<{ coin: string; free: string }[]>([]);
  const [sourceWallet, setSourceWallet] = useState('');
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [sweepPlan, setSweepPlan] = useState<BaseUsdcSweepPlan | null>(null);
  const [sweepPlanError, setSweepPlanError] = useState('');

  const load = useCallback(async () => {

    async function fetchData() {
      const [withdrawalRes, routesRes] = await Promise.all([
        supabase.from('withdrawals').select('*').order('created_at', { ascending: false }).limit(15),
        supabase.from('withdrawal_routes').select('*').order('created_at', { ascending: false }).limit(20),
      ]);
      setCollections(withdrawalRes.data ?? []);
      setRoutes(routesRes.data ?? []);
    }

    async function fetchBalances() {
      try {
        const res = await operatorFetch('binance-withdraw/balance');
        if (!res.ok) throw new Error("Balances could not be refreshed.");
        const data = await res.json();
        if (data.ok && Array.isArray(data.nonZeroBalances)) {
          const usdt = data.nonZeroBalances.find((b: { coin: string }) => b.coin === 'USDT');
          setUsdtBalance(usdt ? parseFloat(usdt.free) : 0);
          setNonUsdtBalances(data.nonZeroBalances.filter((b: { coin: string }) => b.coin !== 'USDT'));
        } else throw new Error("Balance response incomplete.");
      } catch { setUsdtBalance(null); setNonUsdtBalances([]); }
    }

    await Promise.allSettled([fetchData(), fetchBalances()]);
  }, []);
  useVisibilityPolling(load, 30_000);

  const statusIcon: Record<string, JSX.Element> = {
    completed: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />,
    failed: <XCircle className="h-3.5 w-3.5 text-red-400" />,
    pending: <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />,
    confirmed: <RefreshCw className="h-3.5 w-3.5 text-blue-400" />,
  };

  const completedCount = collections.filter(w => w.status === 'completed').length;
  const sellableCoins = nonUsdtBalances.filter(b => parseFloat(b.free) > 0);

  function prepareSweepPlan() {
    try {
      setSweepPlan(planBaseUsdcSweep({ sourceWallet, destination, amount }));
      setSweepPlanError('');
    } catch (cause) {
      setSweepPlan(null);
      setSweepPlanError(cause instanceof Error ? cause.message : 'Sweep plan could not be prepared.');
    }
  }

  return (
    <section>
      <div className="mb-4 flex items-center gap-2">
        <Send className="h-5 w-5 text-cyan-400" />
        <h2 className="text-base font-semibold text-zinc-200">Revenue Collection</h2>
        <span className="ml-auto flex items-center gap-1.5 rounded-full bg-cyan-500/15 px-3 py-1 text-[11px] font-semibold text-cyan-400">
          <Coins className="h-3 w-3" />
          Read-only
        </span>
      </div>

      <div className="space-y-4">
        {/* Stats */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <p className="text-[11px] uppercase text-zinc-600">USDT Balance</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-400">
              {usdtBalance !== null ? `$${usdtBalance.toFixed(2)}` : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <p className="text-[11px] uppercase text-zinc-600">Assets held</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-400">
              {usdtBalance !== null ? sellableCoins.length : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <p className="text-[11px] uppercase text-zinc-600">Collections</p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-zinc-200">{completedCount}</p>
          </div>
        </div>

        {/* Non-USDT Balances */}
        {sellableCoins.length > 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h3 className="mb-3 text-sm font-semibold text-zinc-300">Non-USDT Holdings</h3>
            <div className="space-y-1">
              {sellableCoins.map(b => (
                <div key={b.coin} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-zinc-800/40">
                  <span className="font-mono font-semibold text-zinc-300">{b.coin}</span>
                  <span className="font-mono tabular-nums text-amber-400">{parseFloat(b.free).toFixed(6)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h3 className="text-sm font-semibold text-zinc-300">Sweep settled checkout revenue</h3>
          <p className="mt-2 text-xs text-zinc-400">Exchange balances are read-only here. This app does not liquidate holdings to manufacture revenue. Prepare a Base USDC plan for independent wallet review; this action never signs or broadcasts.</p>
          <form className="mt-4 grid gap-3 sm:grid-cols-3" onSubmit={event => { event.preventDefault(); prepareSweepPlan(); }}>
            <label className="text-xs text-zinc-400">Source wallet<input required value={sourceWallet} onChange={event => setSourceWallet(event.target.value)} placeholder="0x…" className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200" /></label>
            <label className="text-xs text-zinc-400">Destination wallet<input required value={destination} onChange={event => setDestination(event.target.value)} placeholder="0x…" className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200" /></label>
            <label className="text-xs text-zinc-400">USDC amount<input required value={amount} onChange={event => setAmount(event.target.value)} placeholder="0.00" inputMode="decimal" className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200" /></label>
            <button type="submit" className="rounded-lg border border-cyan-500/30 px-4 py-2 text-xs font-semibold text-cyan-300 sm:col-span-3 sm:justify-self-start">Prepare review-only sweep plan</button>
          </form>
          {sweepPlanError && <p role="alert" className="mt-3 text-xs text-red-300">{sweepPlanError}</p>}
          {sweepPlan && <div className="mt-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">
            <p className="font-semibold">{sweepPlan.status} · {sweepPlan.amount} {sweepPlan.asset} · {sweepPlan.network}</p>
            <p className="mt-1 break-all font-mono text-cyan-200">From {sweepPlan.sourceWallet} → {sweepPlan.destination}</p>
            <p className="mt-2 text-cyan-300">No transaction was signed, submitted, or broadcast. Balance, gas, allowance, and final wallet confirmation remain unresolved.</p>
          </div>}
        </div>

        {/* AI Routing Decisions */}
        {routes.length > 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-3 flex items-center gap-2">
              <Radio className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-zinc-300">Collection Log</h3>
              <span className="ml-auto text-[10px] text-zinc-600">Last {routes.length}</span>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {routes.map(r => {
                const w = collections.find(wd => wd.id === r.withdrawal_id);
                return (
                  <div key={r.id} className="rounded-lg border border-zinc-800/60 bg-zinc-950/40 p-3">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        r.strategy === 'spot-sell'
                          ? 'bg-cyan-500/15 text-cyan-400'
                          : r.strategy === 'simulate'
                          ? 'bg-zinc-700/40 text-zinc-400'
                          : 'bg-emerald-500/15 text-emerald-400'
                      }`}>
                        {r.strategy}
                      </span>
                      {r.success
                        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        : <XCircle className="h-3.5 w-3.5 text-red-400" />}
                      <span className="ml-auto font-mono text-[10px] tabular-nums text-zinc-600">
                        {r.latency_ms}ms
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 leading-relaxed mb-1.5">
                      {r.ai_reasoning}
                    </p>
                    {w && (
                      <div className="flex items-center gap-2 text-[10px] text-zinc-600">
                        <span className="font-mono tabular-nums">
                          {Number(w.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} {w.token}
                        </span>
                        {w.tx_hash && (
                          <span className="truncate font-mono" title={w.tx_hash}>
                            ID:{w.tx_hash.slice(0, 12)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* History */}
        {collections.length > 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h3 className="mb-3 text-sm font-semibold text-zinc-300">Collection History</h3>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {collections.map(w => {
                const isSpot = w.tx_hash?.startsWith('SPOT-');
                const isSim = w.tx_hash?.startsWith('SIM-');
                return (
                  <div key={w.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-zinc-800/40">
                    {statusIcon[w.status] ?? statusIcon.pending}
                    <span className="font-mono tabular-nums text-zinc-300">
                      {Number(w.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} {w.token}
                    </span>
                    {isSpot && (
                      <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-400">SPOT</span>
                    )}
                    {isSim && (
                      <span className="rounded bg-zinc-700/40 px-1.5 py-0.5 text-[10px] text-zinc-500">SIM</span>
                    )}
                    {w.status === 'failed' && w.error_message && (
                      <span className="truncate text-[10px] text-red-500" title={w.error_message}>
                        {w.error_message.slice(0, 40)}
                      </span>
                    )}
                    <span className="ml-auto font-mono tabular-nums text-zinc-600">
                      {new Date(w.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
