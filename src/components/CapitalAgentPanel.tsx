// CapitalAgentPanel — OOBE Protocol / Steve Capital challenge.
//
// NEW FILE ONLY. Wiring (parent does this — do not edit the shared files):
//   import CapitalAgentPanel from '@/components/CapitalAgentPanel';
//   …then render <CapitalAgentPanel /> in the chosen workspace screen.
// The panel talks to the `capital-agent` edge function through operatorFetch
// (operator JWT). It plans allocations, shows guardrails, and quotes routes.
// It never signs, never broadcasts, and never moves funds: prepared route
// bundles are for the operator's own wallet to sign.

import { useState, type FormEvent } from 'react';
import { Bot, ShieldCheck, AlertTriangle, CheckCircle2, XCircle, RefreshCw, FlaskConical } from 'lucide-react';
import { operatorFetch } from '@/lib/operatorAuth';

const VENUES = [
  { id: 'jupiter-swap', label: 'Jupiter spot swap' },
  { id: 'kamino-lend', label: 'Kamino lending / yield' },
  { id: 'orca-lp', label: 'Orca liquidity' },
  { id: 'raydium-lp', label: 'Raydium liquidity' },
  { id: 'meteora-vault', label: 'Meteora vault' },
] as const;

interface PlanLeg {
  venue: string;
  label: string;
  pct: number;
  usd: number;
  withinPerTxCeiling: boolean;
  subRoutes: number;
}

interface PlanCheck {
  name: string;
  passed: boolean;
  detail: string;
}

interface AllocationPlan {
  planId: string;
  mode: string;
  totalUsd: number;
  reserveUsd: number;
  deployableUsd: number;
  legs: PlanLeg[];
  guardrails: { maxPerTxUsd: number; max24hUsd: number; maxSingleVenuePct: number; minReserveUsd: number };
  checks: PlanCheck[];
  allChecksPassed?: boolean;
}

interface Status {
  mode: string;
  configured: boolean;
  multihopperMode: string;
  liveEnabled: boolean;
  listingUrl: string;
  steveCapitalUrl: string;
  minFundingUsd: number;
  guardrails: AllocationPlan['guardrails'];
  note: string;
}

export default function CapitalAgentPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  const [totalUsd, setTotalUsd] = useState('100');
  const [pcts, setPcts] = useState<Record<string, string>>({
    'jupiter-swap': '40',
    'kamino-lend': '30',
    'orca-lp': '30',
    'raydium-lp': '',
    'meteora-vault': '',
  });
  const [plan, setPlan] = useState<AllocationPlan | null>(null);
  const [planError, setPlanError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceOwner, setSourceOwner] = useState('');
  const [estimateResult, setEstimateResult] = useState('');
  const [estimateError, setEstimateError] = useState('');

  async function loadStatus() {
    setBusy(true);
    setStatusError('');
    try {
      const res = await operatorFetch('capital-agent?action=status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Status could not be loaded.');
      setStatus(data as Status);
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : 'Status could not be loaded.');
    } finally {
      setBusy(false);
    }
  }

  async function buildPlan(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setPlanError('');
    setPlan(null);
    setEstimateResult('');
    setEstimateError('');
    try {
      const allocations = VENUES
        .map((v) => ({ venue: v.id, pct: Number(pcts[v.id] ?? '') }))
        .filter((a) => a.pct > 0);
      const res = await operatorFetch('capital-agent?action=plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalUsd: Number(totalUsd), allocations }),
      });
      const data = await res.json();
      // A plan that fails a guardrail comes back as 422 WITH the plan, so
      // the failed checks stay visible instead of the plan being dropped.
      if (data.plan) setPlan(data.plan as AllocationPlan);
      if (!res.ok) throw new Error(data.error ?? 'Plan could not be built.');
    } catch (cause) {
      setPlanError(cause instanceof Error ? cause.message : 'Plan could not be built.');
    } finally {
      setBusy(false);
    }
  }

  async function estimateRoutes() {
    if (!plan) return;
    setBusy(true);
    setEstimateError('');
    setEstimateResult('');
    try {
      const res = await operatorFetch('capital-agent?action=estimate-routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, sourceOwner }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Estimates could not be loaded.');
      const lines = (data.legs as { venue: string; usd: number; error?: string; estimate?: unknown }[]).map(
        (l) => `${l.venue}: $${l.usd} — ${l.error ? `error: ${l.error}` : 'live quote received (see function log for full estimate)'}`,
      );
      setEstimateResult(lines.join('\n'));
    } catch (cause) {
      setEstimateError(cause instanceof Error ? cause.message : 'Estimates could not be loaded.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="mb-4 flex items-center gap-2">
        <Bot className="h-5 w-5 text-violet-400" />
        <h2 className="text-base font-semibold text-zinc-200">Capital Agent — OOBE / Steve Capital</h2>
        <span className="ml-auto flex items-center gap-1.5 rounded-full bg-violet-500/15 px-3 py-1 text-[11px] font-semibold text-violet-300">
          <FlaskConical className="h-3 w-3" />
          Simulation by default
        </span>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-xs leading-relaxed text-zinc-400">
            Autonomous capital agent for Solana. Plans allocations across Jupiter, Kamino, Orca,
            Raydium and Meteora, enforces guardrails, and routes value through MultiHopper.
            Planning and quoting move nothing — routes are created only as plans, and the
            operator signs every prepared bundle with their own wallet. The agent itself must
            be deployed and funded on Steve Capital by Popeye (see the function README).
          </p>
          <button
            type="button"
            onClick={loadStatus}
            disabled={busy}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-violet-500/30 px-4 py-2 text-xs font-semibold text-violet-300 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> {status ? 'Refresh status' : 'Load agent status'}
          </button>
          {statusError && <p role="alert" className="mt-3 text-xs text-red-300">{statusError}</p>}
          {status && (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-[11px] uppercase text-zinc-600">Mode</p>
                <p className="mt-1 font-mono text-sm font-bold text-zinc-200">{status.mode}</p>
                <p className="mt-1 text-[11px] text-zinc-500">MultiHopper: {status.multihopperMode}</p>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-[11px] uppercase text-zinc-600">Guardrails</p>
                <p className="mt-1 font-mono text-sm font-bold text-zinc-200">
                  ${status.guardrails.maxPerTxUsd}/tx · ${status.guardrails.max24hUsd}/24h
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Max {status.guardrails.maxSingleVenuePct}% per venue · ${status.guardrails.minReserveUsd} reserve
                </p>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-[11px] uppercase text-zinc-600">Listing</p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  $500 pool · deadline Dec 24, 2026 · min funding ${status.minFundingUsd} USDC
                </p>
                <a href={status.steveCapitalUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[11px] font-semibold text-violet-300 underline">
                  Open Steve Capital
                </a>
              </div>
            </div>
          )}
          {status && <p className="mt-3 text-[11px] text-zinc-500">{status.note}</p>}
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-zinc-300">Build an allocation plan</h3>
          </div>
          <form onSubmit={buildPlan} className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">
              Total capital (USD)
              <input
                required
                value={totalUsd}
                onChange={(event) => setTotalUsd(event.target.value)}
                placeholder="100"
                inputMode="decimal"
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200"
              />
            </label>
            <p className="self-end text-[11px] text-zinc-500">
              Percentages must sum to 100; no venue above 40%. ${status?.guardrails.minReserveUsd ?? 20} stays
              unallocated as reserve.
            </p>
            {VENUES.map((v) => (
              <label key={v.id} className="text-xs text-zinc-400">
                {v.label} (%)
                <input
                  value={pcts[v.id] ?? ''}
                  onChange={(event) => setPcts((prev) => ({ ...prev, [v.id]: event.target.value }))}
                  placeholder="0"
                  inputMode="decimal"
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200"
                />
              </label>
            ))}
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg border border-violet-500/30 px-4 py-2 text-xs font-semibold text-violet-300 disabled:opacity-50 sm:col-span-2 sm:justify-self-start"
            >
              Build plan (no funds move)
            </button>
          </form>
          {planError && <p role="alert" className="mt-3 text-xs text-red-300">{planError}</p>}
          {plan && (
            <div className="mt-4">
              <p className="font-mono text-xs text-zinc-300">
                Plan {plan.planId} · ${plan.totalUsd} total · ${plan.deployableUsd} deployable · $
                {plan.reserveUsd} reserve · {plan.mode}
              </p>
              {plan.allChecksPassed === false && (
                <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  This plan violates a guardrail (see the failed check below) — it is shown for
                  review only and must not be executed as-is. Lower the total or re-balance the legs.
                </p>
              )}
              <div className="mt-3 space-y-1">
                {plan.legs.map((leg) => (
                  <div key={leg.venue} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-zinc-800/40">
                    <span className="font-semibold text-zinc-300">{leg.label}</span>
                    <span className="font-mono tabular-nums text-zinc-400">{leg.pct}%</span>
                    <span className="font-mono tabular-nums text-violet-300">${leg.usd.toFixed(2)}</span>
                    {leg.subRoutes > 1 && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">
                        split into {leg.subRoutes} sub-routes (per-tx ceiling)
                      </span>
                    )}
                    <span className="ml-auto text-[10px] text-zinc-600">{leg.venue}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 space-y-1">
                {plan.checks.map((c) => (
                  <p key={c.name} className="flex items-start gap-2 text-[11px] text-zinc-400">
                    {c.passed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />}
                    <span><strong className="text-zinc-300">{c.name}:</strong> {c.detail}</span>
                  </p>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="text-xs text-zinc-400">
                  Agent wallet (source owner) — for live MultiHopper quotes
                  <input
                    value={sourceOwner}
                    onChange={(event) => setSourceOwner(event.target.value)}
                    placeholder="Solana wallet address"
                    className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200"
                  />
                </label>
                <button
                  type="button"
                  onClick={estimateRoutes}
                  disabled={busy || !sourceOwner}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-300 disabled:opacity-50"
                >
                  Quote routes (MultiHopper estimate)
                </button>
              </div>
              {estimateError && <p role="alert" className="mt-3 text-xs text-red-300">{estimateError}</p>}
              {estimateResult && (
                <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 font-mono text-[11px] text-zinc-300">{estimateResult}</pre>
              )}
              <p className="mt-3 flex items-start gap-2 text-[11px] text-amber-300/90">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Creating routes only plans them. Nothing moves until you sign the prepared bundle
                with your own wallet and confirm. Live mainnet routing stays locked until Popeye
                enables it with the live secrets.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
