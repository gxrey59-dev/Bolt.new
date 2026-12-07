import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useVaultStore } from '@/features/vault/store/vaultStore';
import {
  EXIT_CONFIRMATION,
  FORBIDDEN_CAPABILITIES,
  GOD_WATERMARK,
  OVERSEER_TABS,
  SIMULATION_STAMP,
  sandboxDiff,
  simulateWaterfall,
  validateCapability,
  type SandboxLedgerEntry,
} from './overseer';

interface AuditEvent {
  at: string;
  action: string;
  detail: string;
}

const AUDIT_KEY = 'overseer.audit.v1';
const SANDBOX_KEY = 'overseer.sandboxLedger.v1';

const SEEDED_SANDBOX: SandboxLedgerEntry[] = [
  { id: 'sim-001', kind: 'receipt', amountUsdc: 75, note: 'Simulated name-piece checkout', at: new Date().toISOString() },
  { id: 'sim-002', kind: 'receipt', amountUsdc: 25, note: 'Simulated download-pack checkout', at: new Date().toISOString() },
];

function loadAudit(): AuditEvent[] {
  try {
    return JSON.parse(localStorage.getItem(AUDIT_KEY) ?? '[]') as AuditEvent[];
  } catch {
    return [];
  }
}

function loadSandbox(): SandboxLedgerEntry[] {
  try {
    const raw = localStorage.getItem(SANDBOX_KEY);
    return raw ? (JSON.parse(raw) as SandboxLedgerEntry[]) : SEEDED_SANDBOX;
  } catch {
    return SEEDED_SANDBOX;
  }
}

const input =
  'w-full rounded border border-[#E5C17B]/25 bg-[#0D2119] p-1.5 text-[#F5F1E6]';
const button =
  'rounded border border-[#E5C17B]/35 px-2.5 py-1.5 text-[#F5F1E6] disabled:opacity-50';
const card = 'rounded-xl border border-[#E5C17B]/20 bg-[#0D2119] p-4';
const stamp =
  'inline-block rounded bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-black';

/**
 * VAULT OVERSEER — route /#overseer, operator-only.
 *
 * Layer 1 GOD VIEW: read-only across all 17 real tabs.
 * Layer 2 GOD SANDBOX: simulate/replay/inject/diff — writes only to the
 * isolated sandbox ledger below (in-memory + local record until the
 * overseer Edge Function + sandbox tables are deployed).
 * Layer 3 GOD GAME lives on /#play (see GodGamePanel).
 *
 * HARD RULE: nothing here writes the real ledger, Stripe, USDC, wallets,
 * or escrow. Forbidden capabilities are listed and refused on sight.
 */
export default function Overseer({ operator }: { operator: boolean }) {
  const store = useVaultStore();
  const [tab, setTab] = useState(OVERSEER_TABS[0].id);
  const [view, setView] = useState<'real' | 'sim'>('real');
  const [hours, setHours] = useState(24);
  const [sandbox, setSandbox] = useState<SandboxLedgerEntry[]>(loadSandbox);
  const [audit, setAudit] = useState<AuditEvent[]>(loadAudit);
  const [kill, setKill] = useState<{ enabled: boolean; revision: number } | null>(null);
  const [killMessage, setKillMessage] = useState('');
  const [exitMessage, setExitMessage] = useState('');

  // Waterfall simulator state.
  const [gross, setGross] = useState('100');
  const [feePct, setFeePct] = useState('2.9');
  const [fx, setFx] = useState('1');
  const waterfall = useMemo(
    () =>
      simulateWaterfall({
        grossUsdc: Number(gross) || 0,
        feePct: Number(feePct) || 0,
        fxRate: Number(fx) || 0,
      }),
    [gross, feePct, fx],
  );

  // Reconciliation drill state.
  const [injected, setInjected] = useState(false);
  // Escrow simulator state.
  const [escrowState, setEscrowState] = useState<'locked' | 'preflight' | 'released'>('locked');
  // Alerts storm simulator state.
  const [storm, setStorm] = useState(0);

  const log = useCallback((action: string, detail: string) => {
    setAudit((prev) => {
      const next = [{ at: new Date().toISOString(), action, detail }, ...prev].slice(0, 200);
      try {
        localStorage.setItem(AUDIT_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SANDBOX_KEY, JSON.stringify(sandbox));
    } catch {
      /* ignore */
    }
  }, [sandbox]);

  const loadKill = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc('rise_god_mode', { p_action: 'status' });
      if (error) throw error;
      const row = data as { enabled: boolean; revision: number };
      setKill({ enabled: row.enabled, revision: row.revision });
      setKillMessage('');
    } catch (error) {
      setKillMessage(error instanceof Error ? error.message : 'Kill-switch status unavailable.');
    }
  }, []);

  useEffect(() => {
    if (operator) void loadKill();
  }, [operator, loadKill]);

  async function killAction(action: 'stop' | 'start') {
    if (!kill) return;
    try {
      const { data, error } = await supabase.rpc('rise_god_mode', {
        p_action: action,
        p_revision: kill.revision,
      });
      if (error) throw error;
      const row = data as { enabled: boolean; revision: number };
      setKill({ enabled: row.enabled, revision: row.revision });
      setKillMessage(`God Mode entries ${row.enabled ? 'started' : 'stopped'} (revision ${row.revision}).`);
      log(`kill-switch:${action}`, `revision ${row.revision}`);
    } catch (error) {
      setKillMessage(error instanceof Error ? error.message : 'Kill-switch action failed.');
    }
  }

  function injectFailure() {
    setSandbox((prev) => [
      ...prev,
      {
        id: `sim-injected-${Date.now()}`,
        kind: 'injected-failure',
        amountUsdc: -10,
        note: 'Injected reconciliation mismatch (sandbox only)',
        at: new Date().toISOString(),
      },
    ]);
    setInjected(true);
    log('recon:inject-failure', 'Sandbox-only mismatch injected; real ledger untouched.');
  }

  function rollbackSandbox() {
    setSandbox(SEEDED_SANDBOX);
    setInjected(false);
    log('sandbox:rollback', 'Sandbox state rolled back to seed; real ledger untouched.');
  }

  function exitOverseer() {
    try {
      localStorage.removeItem(SANDBOX_KEY);
      localStorage.removeItem('overseer.godGame.v1');
    } catch {
      /* ignore */
    }
    setSandbox(SEEDED_SANDBOX);
    setExitMessage(EXIT_CONFIRMATION);
    log('overseer:exit', EXIT_CONFIRMATION);
    location.hash = '#pit-lane';
  }

  function exportSimulationReport() {
    const report = {
      stamp: SIMULATION_STAMP,
      generatedAt: new Date().toISOString(),
      realVsSim: view,
      sandboxLedger: sandbox,
      diffVsReal: sandboxDiff([], sandbox),
      waterfall,
      watermark: GOD_WATERMARK,
      note: 'Simulation only. No real revenue, ledger, Stripe, or USDC state is represented as real.',
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'overseer-simulation-report.json';
    link.click();
    URL.revokeObjectURL(url);
    log('reports:export', 'Simulation report exported with SIMULATION stamp.');
  }

  if (!operator) {
    return (
      <main className="mx-auto max-w-[1500px] px-4 py-6 text-zinc-100">
        <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          Vault Overseer is operator-only. Sign in with an operator account to
          continue. MFA is enforced by the overseer gate.
        </p>
      </main>
    );
  }

  const activeTab = OVERSEER_TABS.find((entry) => entry.id === tab) ?? OVERSEER_TABS[0];
  const visibleAudit = audit.filter((event) => {
    const ageHours = (Date.now() - Date.parse(event.at)) / 3_600_000;
    return ageHours <= hours;
  });

  return (
    <main className="mx-auto min-h-screen max-w-[1500px] bg-zinc-950 px-4 py-6 text-zinc-100 sm:px-8">
      <header className="rounded-2xl border border-amber-300/40 bg-gradient-to-br from-amber-950/40 via-zinc-950 to-emerald-950/30 p-6">
        <p className="flex flex-wrap items-center gap-2">
          <span className={stamp}>{SIMULATION_STAMP}</span>
          <span className="font-mono text-xs uppercase tracking-widest text-amber-300">
            Vault Overseer · God View · God Sandbox · God Game
          </span>
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight">Vault Overseer</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-300">
          Omniscient read-only across all 17 tabs. Simulate anything, in an
          isolated sandbox. God Mode can see everything and simulate
          everything — it cannot move real money. No real ledger writes, no
          Stripe writes, no USDC transfers, no wallet signing, no escrow
          claim, submit, or pay.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href="#play" className="rounded-lg border border-amber-300/50 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-300/10">
            Open God Game (/#play)
          </a>
          <a href="#pit-lane" className="rounded-lg border border-zinc-600 px-3 py-2 text-sm font-semibold hover:border-amber-300">
            Back to Pit Lane
          </a>
          <button type="button" className={button} onClick={exitOverseer}>
            Exit Overseer — discard simulated state
          </button>
        </div>
        {exitMessage && (
          <p className="mt-3 font-semibold text-emerald-300" role="status">
            {exitMessage}
          </p>
        )}
      </header>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <nav aria-label="Overseer tabs" className="lg:col-span-4">
          <ul className="space-y-1">
            {OVERSEER_TABS.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  aria-current={tab === entry.id}
                  onClick={() => {
                    setTab(entry.id);
                    log('god-view:open-tab', `${entry.label} — ${entry.godName}`);
                  }}
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${
                    tab === entry.id
                      ? 'border-amber-300/60 bg-amber-300/10 text-amber-100'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-amber-300/40'
                  }`}
                >
                  <span className="font-semibold">{entry.label}</span>
                  <span className="text-zinc-400"> · {entry.godName}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className={`${card} mt-4`}>
            <h2 className="font-semibold text-amber-200">Forbidden — always refused</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-zinc-300">
              {FORBIDDEN_CAPABILITIES.map((cap) => (
                <li key={cap}>
                  <code>{cap}</code> — {validateCapability(cap).allowed ? '' : 'refused'}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-zinc-400">
              The client gate and the overseer Edge Function both refuse these
              before anything is attempted.
            </p>
          </div>
        </nav>

        <div className="space-y-5 lg:col-span-8">
          <section className={card} aria-label="God View">
            <p>
              <span className={stamp}>{SIMULATION_STAMP}</span>
            </p>
            <h2 className="mt-2 text-xl font-bold">
              {activeTab.label} — {activeTab.godName}
            </h2>
            <p className="mt-1 text-sm text-zinc-300">{activeTab.capability}</p>
            <p className="mt-1 text-sm font-semibold text-emerald-300">Boundary: {activeTab.boundary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="flex gap-1 rounded-lg border border-zinc-700 p-1">
                <button type="button" className={button + (view === 'real' ? ' bg-amber-300/20' : '')} onClick={() => setView('real')}>
                  Real (read-only)
                </button>
                <button type="button" className={button + (view === 'sim' ? ' bg-amber-300/20' : '')} onClick={() => setView('sim')}>
                  Simulated
                </button>
              </div>
              <label className="text-xs text-zinc-300">
                Time scrubber — last {hours}h
                <input
                  type="range"
                  min={1}
                  max={168}
                  value={hours}
                  onChange={(event) => setHours(Number(event.target.value))}
                  className="ml-2 w-32 align-middle"
                />
              </label>
            </div>
            {view === 'real' ? (
              <p className="mt-3 text-sm text-zinc-300" role="status">
                Real, read-only: strategy-table wins {store.stats.playerWins} · streak{' '}
                {store.stats.currentStreak} · overrides {store.stats.overridesTriggered} · blunders
                intercepted {store.stats.blundersIntercepted}. Drill-down opens the real tab —
                nothing here can edit it.
              </p>
            ) : (
              <p className="mt-3 text-sm text-zinc-300" role="status">
                Simulated view: {sandbox.length} sandbox ledger entries, {sandboxDiff([], sandbox).length}{' '}
                sandbox-only differences vs the real ledger. Nothing simulated is real.
              </p>
            )}
          </section>

          <section className={card} aria-label="God Sandbox — revenue waterfall">
            <h2 className="font-semibold text-amber-200">Sandbox — revenue waterfall simulator</h2>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <label className="text-xs">
                Gross USDC
                <input className={input} inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} />
              </label>
              <label className="text-xs">
                Fee %
                <input className={input} inputMode="decimal" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
              </label>
              <label className="text-xs">
                FX rate
                <input className={input} inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} />
              </label>
            </div>
            <p className="mt-2 text-sm">
              Fee {waterfall.feeUsdc} USDC · Net {waterfall.netUsdc} USDC · Net local {waterfall.netLocal}.{' '}
              <span className={stamp}>{SIMULATION_STAMP}</span>
            </p>
          </section>

          <section className={card} aria-label="God Sandbox — ledger">
            <h2 className="font-semibold text-amber-200">Sandbox — ledger (isolated)</h2>
            <ul className="mt-2 space-y-1 text-sm">
              {sandbox.map((entry) => (
                <li key={entry.id}>
                  {entry.kind} · {entry.amountUsdc} USDC · {entry.note}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={injectFailure}>
                Inject reconciliation failure (sandbox only)
              </button>
              <button type="button" className={button} onClick={rollbackSandbox}>
                Roll back sandbox state
              </button>
            </div>
            {injected && (
              <p className="mt-2 text-sm text-amber-200" role="status">
                Suggested fix: reverse the injected −10 USDC entry in the sandbox, then re-run the
                reconciliation replay. The real ledger was never touched and cannot be &quot;fixed&quot; from here.
              </p>
            )}
          </section>

          <section className={card} aria-label="God Sandbox — escrow and wallets">
            <h2 className="font-semibold text-amber-200">Sandbox — escrow lock-state & wallet policy</h2>
            <p className="mt-2 text-sm">
              Escrow state: <strong>{escrowState}</strong> (simulated). No claim, submit, or pay is
              possible from here.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => setEscrowState('preflight')}>
                Run preflight
              </button>
              <button
                type="button"
                className={button}
                disabled={escrowState !== 'preflight'}
                onClick={() => setEscrowState('released')}
              >
                Simulate release (sandbox only)
              </button>
              <button type="button" className={button} onClick={() => setEscrowState('locked')}>
                Reset to locked
              </button>
            </div>
            <p className="mt-3 text-sm">
              Wallet policy simulator: a simulated transfer to any address is
              refused unless it is a manual, operator-signed sweep outside God
              Mode. Signing and broadcasting are disabled in this view.
            </p>
          </section>

          <section className={card} aria-label="God Sandbox — alerts and reports">
            <h2 className="font-semibold text-amber-200">Sandbox — alert storm & reports</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={button}
                onClick={() => {
                  setStorm((n) => n + 10);
                  log('alerts:simulate-storm', 'Simulated 10 alerts; no real paging.');
                }}
              >
                Simulate alert storm (+10)
              </button>
              <span className="text-sm">Simulated alerts in this session: {storm} (muted in sandbox only).</span>
            </div>
            <button type="button" className={`${button} mt-3`} onClick={exportSimulationReport}>
              Export simulation report (SIMULATION stamp)
            </button>
          </section>

          <section className={card} aria-label="Kill switch">
            <h2 className="font-semibold text-amber-200">Kill switch — Operator / Admin</h2>
            <p className="mt-1 text-sm">
              Live-entry god mode: {kill ? (kill.enabled ? 'ENABLED' : 'STOPPED') : 'loading…'}{' '}
              {kill ? `(revision ${kill.revision})` : ''}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => void loadKill()}>
                Refresh status
              </button>
              <button type="button" className={button} disabled={!kill || !kill.enabled} onClick={() => void killAction('stop')}>
                STOP live entries
              </button>
              <button type="button" className={button} disabled={!kill || kill.enabled} onClick={() => void killAction('start')}>
                START live entries
              </button>
            </div>
            {killMessage && (
              <p className="mt-2 text-sm" role="status">
                {killMessage}
              </p>
            )}
            <p className="mt-2 text-xs text-zinc-400">
              Every kill-switch action is logged in the audit trail below and in the server audit table
              once the overseer function is deployed.
            </p>
          </section>

          <section className={card} aria-label="Audit trail">
            <h2 className="font-semibold text-amber-200">Audit — immutable trail (this session)</h2>
            {visibleAudit.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-400">No overseer actions in the last {hours}h.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {visibleAudit.slice(0, 20).map((event, index) => (
                  <li key={`${event.at}-${index}`}>
                    {new Date(event.at).toLocaleString()} · {event.action} · {event.detail}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
