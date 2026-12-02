import { useState } from 'react';
import OmniController from './OmniController';
import { operatorFetch } from '@/lib/operatorAuth';
import { supabase } from '@/lib/supabase';
import { callWallet } from '@/lib/swarmWallet';
import { vaultCall } from '@/features/vault/api';

const checkDeadline = () => AbortSignal.timeout(12_000);
type Check = { name: string; run: () => Promise<string> };
const phaseOneChecks: Check[] = [
  { name: 'Scheduled market scan', run: async () => {
    const { data, error } = await supabase.rpc('rise_scanner_heartbeat').abortSignal(checkDeadline());
    if (error || !Number.isSafeInteger(data?.scanned) || typeof data?.halted !== 'boolean') throw new Error();
    const age = Date.now() - Date.parse(data.checkedAt);
    if (!Number.isFinite(age) || age < -60_000 || age > 5 * 60_000) return 'No recent scanner heartbeat';
    return data.halted ? 'Halted' : `${data.scanned} pairs in the latest run`;
  } },
  { name: 'Bullish signal check', run: async () => {
    const response = await operatorFetch('omni-bullish-scan', { signal: checkDeadline() });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (data.ordersEnabled !== false || !Array.isArray(data.results)) throw new Error();
    const quotes = data.results.filter((row: {signal: string}) => ['wait', 'bullish_watch'].includes(row.signal));
    return quotes.length ? `${quotes.length} of ${data.results.length} feeds responded · no orders` : 'No current candle feeds';
  } },
  { name: 'Approved Polygon address', run: async () => {
    const data = await callWallet('status', { signal: checkDeadline() });
    if (!data.wallet) return 'Not configured';
    return data.balances ? 'Address matched · balance data loaded' : 'Address matched · balances unavailable';
  } },
  { name: 'Verified order revenue', run: async () => {
    const data = await vaultCall<{verifiedOrdersCount: number; verifiedOrdersRevenueUsd: number}>('revenue-score', undefined, checkDeadline());
    if (!Number.isSafeInteger(data?.verifiedOrdersCount) || data.verifiedOrdersCount < 0 || !Number.isFinite(data.verifiedOrdersRevenueUsd) || data.verifiedOrdersRevenueUsd < 0) throw new Error();
    const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    return `${usd.format(data.verifiedOrdersRevenueUsd)} · ${data.verifiedOrdersCount} verified paid orders`;
  } },
];
import {
  Crown, Rocket, TrendingUp, Building2, Globe, CheckCircle2,
  Circle, ArrowRight, ChevronDown, Target,
} from 'lucide-react';

interface Milestone {
  label: string;
  done?: boolean;
}

interface Phase {
  id: number;
  name: string;
  target: string;
  timeline: string;
  icon: typeof Rocket;
  accent: string;
  bar: string;
  glow: string;
  milestones: Milestone[];
}

const PHASES: Phase[] = [
  {
    id: 1,
    name: 'Prove the first paid delivery',
    target: 'First verified sale',
    timeline: 'Validation phase',
    icon: Rocket,
    accent: 'text-emerald-400',
    bar: 'bg-emerald-400',
    glow: 'from-emerald-500/15',
    milestones: [
      { label: 'Collect and verify payment for one real order', done: false },
      { label: 'Create the delivery job only after payment clears', done: false },
      { label: 'Fulfill the order and record its actual margin', done: false },
      { label: 'Compare fee-free leads with a fixed-price app audit or a RISE artwork license', done: false },
    ],
  },
  {
    id: 2,
    name: 'Productize',
    target: '$100K/mo',
    timeline: 'After product validation',
    icon: TrendingUp,
    accent: 'text-cyan-400',
    bar: 'bg-cyan-400',
    glow: 'from-cyan-500/15',
    milestones: [
      { label: 'Launch signal subscription SaaS (Stripe)', done: false },
      { label: 'Review marketplace terms for original collectibles', done: false },
      { label: 'Scale DeFi TVL to $1M+', done: false },
      { label: 'Package strategies for licensing', done: false },
    ],
  },
  {
    id: 3,
    name: 'Scale & Distribute',
    target: '$1M/mo',
    timeline: 'After repeatable demand',
    icon: Building2,
    accent: 'text-amber-400',
    bar: 'bg-amber-400',
    glow: 'from-amber-500/15',
    milestones: [
      { label: '10K+ SaaS subscribers at $50–100/mo', done: false },
      { label: 'Evaluate collectible rights and resale terms', done: false },
      { label: '$10M+ DeFi TVL across swarms', done: false },
      { label: 'White-label strategy to 50+ funds', done: false },
    ],
  },
  {
    id: 4,
    name: 'Institutional & DAO',
    target: '$10M/mo',
    timeline: 'After operational review',
    icon: Globe,
    accent: 'text-sky-400',
    bar: 'bg-sky-400',
    glow: 'from-sky-500/15',
    milestones: [
      { label: 'Launch faction DAO with governance token', done: false },
      { label: '$100M+ treasury AUM', done: false },
      { label: 'Institutional trading desk', done: false },
      { label: 'API platform for swarm intelligence', done: false },
    ],
  },
];

export default function BillionRoadmap() {
  const [expanded, setExpanded] = useState<number | null>(1);
  const [checks, setChecks] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const runChecks = async () => {
    if (running) return;
    setRunning(true);
    setChecks(Object.fromEntries(phaseOneChecks.map(({ name }) => [name, 'Checking…'])));
    await Promise.all(phaseOneChecks.map(async ({ name, run }) => {
      let result = 'Unavailable';
      try { result = await run(); } catch { /* Do not infer zero from a failed read. */ }
      setChecks(previous => ({ ...previous, [name]: result }));
    }));
    setRunning(false);
  };

  return (
    <section className="space-y-5">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-500/20 bg-gradient-to-br from-zinc-900 via-zinc-950 to-black p-6">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-amber-500/10 blur-3xl" />
        <div className="absolute -left-12 -bottom-12 h-56 w-56 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-2 mb-3">
            <Crown className="h-6 w-6 text-amber-400" />
            <h2 className="text-xl font-bold text-zinc-100">Growth roadmap</h2>
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400">PLANNING SCENARIO</span>
          </div>
          <p className="text-sm text-zinc-400 max-w-2xl">
            Four planning phases from operational validation to larger distribution. Each milestone needs evidence before advancing. The long-range goal is aspirational, not a forecast or current earnings.
          </p>

          <div className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3">
            <div className="text-xs text-amber-300">North-star target</div>
            <div className="text-2xl font-bold text-zinc-100">$10 zillion</div>
            <p className="mt-1 text-xs text-zinc-400">A stretch goal, not a measurable dollar balance or payout threshold.</p>
          </div>

          {/* Phase markers */}
          <div className="mt-5 flex items-center gap-1">
            {PHASES.map((p, i) => (
              <div key={p.id} className="flex-1">
                <div
                  className={`h-2 rounded-full bg-gradient-to-r ${p.glow} to-transparent`}
                  style={{ opacity: expanded === p.id ? 1 : 0.5 }}
                />
                <div className="mt-1.5 flex items-center justify-between">
                  <span className={`text-[9px] font-bold uppercase tracking-wider ${p.accent}`}>
                    Phase {p.id}
                  </span>
                  {i < PHASES.length - 1 && (
                    <ArrowRight className="h-3 w-3 text-zinc-700" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <section className="space-y-3 rounded-xl border border-zinc-800 p-5">
        <h3 className="font-semibold text-zinc-100">Phase 1 live checks</h3>
        <p className="text-sm text-zinc-400">Read-only validation. No orders, payouts, or claims of profit from scanner signals.</p>
        <button type="button" disabled={running} onClick={() => void runChecks()} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm text-zinc-100 disabled:opacity-50">
          {running ? 'Checking…' : 'Run live checks'}
        </button>
        <dl aria-live="polite" className="grid gap-2 sm:grid-cols-2">
          {phaseOneChecks.map(({ name }) => <div key={name} className="rounded-lg bg-zinc-950 p-3">
            <dt className="text-xs text-zinc-400">{name}</dt>
            <dd className="text-sm text-zinc-100">{checks[name] ?? 'Not run'}</dd>
          </div>)}
        </dl>
      </section>

      <OmniController />

      {/* Phase cards */}
      <div className="space-y-3">
        {PHASES.map(phase => {
          const Icon = phase.icon;
          const isOpen = expanded === phase.id;
          const doneCount = phase.milestones.filter(m => m.done).length;
          const progress = (doneCount / phase.milestones.length) * 100;

          return (
            <div
              key={phase.id}
              className={`rounded-2xl border bg-gradient-to-br from-zinc-900/90 to-zinc-950/90 transition-all ${
                isOpen ? 'border-amber-500/30' : 'border-zinc-800'
              }`}
            >
              <button
                onClick={() => setExpanded(isOpen ? null : phase.id)}
                className="flex w-full items-center gap-4 p-5 text-left"
              >
                {/* Phase number badge */}
                <div className={`flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${phase.glow} to-transparent flex-shrink-0`}>
                  <Icon className={`h-5 w-5 ${phase.accent}`} />
                </div>

                {/* Phase info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${phase.accent}`}>
                      Phase {phase.id}
                    </span>
                    <h3 className="text-base font-bold text-zinc-100">{phase.name}</h3>
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-[11px] text-zinc-500">
                    <span className="flex items-center gap-1">
                      <Target className="h-3 w-3" />
                      Target: {phase.target}
                    </span>
                    <span className="text-zinc-700">·</span>
                    <span>{phase.timeline}</span>
                  </div>
                </div>

                {/* Progress mini-bar */}
                <div className="hidden sm:block flex-shrink-0 w-28">
                  <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-1.5 rounded-full transition-all ${phase.bar}`}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="mt-1 text-right text-[9px] text-zinc-600">
                    {doneCount}/{phase.milestones.length} done
                  </p>
                </div>

                <ChevronDown className={`h-4 w-4 text-zinc-600 transition-transform flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`} />
              </button>

              {/* Expanded milestones */}
              {isOpen && (
                <div className="border-t border-zinc-800/60 px-5 pb-5 pt-4 animate-fade-in">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {phase.milestones.map((m, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2.5 rounded-lg bg-zinc-950/50 px-3 py-2.5"
                      >
                        {m.done ? (
                          <CheckCircle2 className={`h-4 w-4 flex-shrink-0 mt-0.5 ${phase.accent}`} />
                        ) : (
                          <Circle className="h-4 w-4 flex-shrink-0 mt-0.5 text-zinc-700" />
                        )}
                        <span className={`text-xs leading-relaxed ${m.done ? 'text-zinc-300' : 'text-zinc-400'}`}>
                          {m.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
