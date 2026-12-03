import { WorkspaceSection } from './components/WorkspaceSection';
import { PaidJobStatus } from './features/vault/components/PaidJobStatus';
import TerminalNav from './components/TerminalNav';
import { OracleDock } from './features/oracle/OracleDock';
import { lazy, Suspense, useState, useCallback, useEffect, useRef } from 'react';
import { LayoutDashboard, Monitor, Table, Settings, Radio, Network, Crown, Flame, Target, BarChart3, ArrowUpFromLine, Activity, Wallet, LockKeyhole, Rss } from 'lucide-react';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import type { TabId, Faction, Signal, Sweep, CircuitBreaker, Sentiment, AuditEntry } from '@/lib/types';
import Header from '@/components/Header';
import OperatorGate from '@/components/OperatorGate';
import OperatorStatusCard from '@/components/OperatorStatusCard';
import ErrorBoundary from '@/components/ErrorBoundary';
import Overview from '@/components/Overview';
import { useOperatorSession } from '@/lib/useOperatorSession';
import { operatorFetch, signOutOperator } from '@/lib/operatorAuth';

const FactionGrid = lazy(() => import('@/components/FactionGrid'));
const SignalFeed = lazy(() => import('@/components/SignalFeed'));
const AuditFeed = lazy(() => import('@/components/AuditFeed'));
const WithdrawalErrorLog = lazy(() => import('@/components/WithdrawalErrorLog'));
const IntruderScannerPanel = lazy(() => import('@/components/IntruderScannerPanel'));
const BinanceKeyStatusBadge = lazy(() => import('@/components/BinanceKeyStatusBadge'));
const WithdrawalStatusBanner = lazy(() => import('@/components/WithdrawalStatusBanner'));
const DashboardView = lazy(() => import('@/components/DashboardView'));
const SecurityStatusBar = lazy(() => import('@/components/SecurityStatusBar'));
const FactionPerformanceDashboard = lazy(() => import('@/components/FactionPerformanceDashboard'));
const SentimentOverride = lazy(() => import('@/components/SentimentOverride'));
const TableView = lazy(() => import('@/components/TableView'));
const TreasuryTransferHistory = lazy(() => import('@/components/TreasuryTransferHistory'));
const RevenueVault = lazy(() => import('@/features/vault/RevenueVault'));
const PlayVault = lazy(() => import('@/features/vault/PlayVault'));
const RevenueSweepPanel = lazy(() => import('@/components/RevenueSweepPanel'));
const BinanceFeedPanel = lazy(() => import('@/components/BinanceFeedPanel'));
const CircuitBreakerPanel = lazy(() => import('@/components/CircuitBreakerPanel'));
const LiveTradingDashboard = lazy(() => import('@/components/LiveTradingDashboard'));
const DeFiSwarmPanel = lazy(() => import('@/components/DeFiSwarmPanel'));
const SwarmWalletSetup = lazy(() => import('@/components/SwarmWalletSetup'));
const RevenueCommandCenter = lazy(() => import('@/components/RevenueCommandCenter'));
const ProfitHistory = lazy(() => import('@/components/ProfitHistory'));
const RevenueSprintDashboard = lazy(() => import('@/components/RevenueSprintDashboard'));
const BillionRoadmap = lazy(() => import('@/components/BillionRoadmap'));
const WithdrawalPanel = lazy(() => import('@/components/WithdrawalPanel'));
const LiveExecutionDashboard = lazy(() => import('@/components/LiveExecutionDashboard'));

const PitLane = lazy(() => import('@/components/PitLane'));
const SignalsPro = lazy(() => import('@/components/SignalsPro'));



const TABS: { id: TabId; label: string; icon: typeof Monitor }[] = [
  { id: 'pit-lane', label: 'Pit Lane', icon: Activity },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'sprint', label: '24h Sprint', icon: Flame },
  { id: 'live', label: 'Live Terminal', icon: Radio },
  { id: 'execution', label: 'Live Execution', icon: Activity },
  { id: 'command', label: 'Command Center', icon: Monitor },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'performance', label: 'Performance', icon: BarChart3 },
  { id: 'table', label: 'Table View', icon: Table },
  { id: 'operations', label: 'Operations', icon: Settings },
  { id: 'vault', label: 'Revenue Vault', icon: LockKeyhole },
  { id: 'signals-pro', label: 'Signals Pro', icon: Rss },
  { id: 'swarm', label: 'DeFi Swarms', icon: Network },
  { id: 'swarm-wallet', label: 'Swarm Wallet', icon: Wallet },
  { id: 'revenue', label: 'Revenue', icon: Crown },
  { id: 'withdrawal', label: 'Withdrawal', icon: ArrowUpFromLine },
  { id: 'roadmap', label: 'Roadmap', icon: Target },
];

function tabFromHash(): TabId | 'play' | null {
  const id = window.location.hash.slice(1);
  if (id === 'play') return 'play';
  if (id === 'maintenance') return 'overview';
  return TABS.find(t => t.id === id)?.id ?? null;
}

function Workspace() {
  const [tab, setTab] = useState<TabId | 'play'>(() => tabFromHash() ?? 'pit-lane');

  const stopJump = useRef<() => void>(() => {});
  const reveal = useCallback((id: TabId) => {
    stopJump.current();
    const target = document.getElementById('section-' + id);
    if (!target) return;
    const align = () => target.scrollIntoView({ behavior: 'instant', block: 'start' });
    align();
    // Neighboring live panels can grow as their data arrives. Keep the destination
    // in view until layout settles or the operator takes over scrolling.
    const observer = new ResizeObserver(align);
    const listener = new AbortController();
    const stop = () => {
      observer.disconnect();
      listener.abort();
      window.clearTimeout(timer);
    };
    const timer = window.setTimeout(stop, 5000);
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(event, stop, { signal: listener.signal, passive: true, capture: true });
    }
    const parent = target.parentElement;
    for (const panel of Array.from(parent?.children ?? [])) {
      observer.observe(panel);
      if (panel === target) break;
    }
    stopJump.current = stop;
  }, []);
  useEffect(() => () => stopJump.current(), []);

  useEffect(() => {
    const sync = () => {
      const fromHash = tabFromHash();
      if (fromHash) setTab(fromHash);
      if (fromHash && fromHash !== 'play') reveal(fromHash);
      else stopJump.current();
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, [reveal]);

  function switchTab(next: TabId) {
    setTab(next);
    reveal(next);
    if (window.location.hash !== `#${next}`) {
      window.history.pushState(null, '', `#${next}`);
    }
  }
  const [factions, setFactions] = useState<Faction[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [sweeps, setSweeps] = useState<Sweep[]>([]);
  const [breakers, setBreakers] = useState<CircuitBreaker[]>([]);
  const [sentiment, setSentiment] = useState<Sentiment | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [dataError, setDataError] = useState('');
  const [sessionError, setSessionError] = useState('');
  const { status: operatorStatus, email: operatorEmail } = useOperatorSession();

  useEffect(() => {
    const initial = tabFromHash();
    if (operatorStatus === 'operator' && initial && initial !== 'pit-lane' && initial !== 'play') {
      reveal(initial);
    }
  }, [operatorStatus, reveal]);

  const fetchAll = useCallback(async () => {
    const response = await operatorFetch('binance-feed/dashboard-data', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Dashboard connection returned HTTP ${response.status}.`);
    const data = await response.json() as {
      factions: Faction[]; signals: Signal[]; sweeps: Sweep[];
      breakers: CircuitBreaker[]; sentiment: Sentiment | null; audit: AuditEntry[];
    };
    setFactions(data.factions);
    setSignals(data.signals);
    setSweeps(data.sweeps);
    setBreakers(data.breakers);
    setSentiment(data.sentiment);
    setAudit(data.audit);
    setDataError('');
  }, []);

  const refreshDashboard = useCallback(async () => {
    try {
      await fetchAll();
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Dashboard data is unavailable.');
    }
  }, [fetchAll]);

  useVisibilityPolling(refreshDashboard, 10_000, operatorStatus === 'operator' && tab !== 'play');

  function renderPanel(id: TabId) {
    switch (id) {
      case 'pit-lane': return <PitLane onSignOut={() => { void signOutOperator().catch(() => setSessionError('Sign-out failed.')); }} />;
      case 'overview': return <Overview operator={operatorStatus === 'operator'} onNavigate={switchTab} />;
      case 'sprint': return <RevenueSprintDashboard />;
      case 'live': return (
        <OperatorGate status={operatorStatus}>
          <LiveTradingDashboard />
        </OperatorGate>
      );
      case 'execution': return (
        <OperatorGate status={operatorStatus}>
          <LiveExecutionDashboard />
        </OperatorGate>
      );
      case 'command': return (
        <>
          <FactionGrid factions={factions} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SignalFeed signals={signals} />
            <AuditFeed entries={audit} />
          </div>
        </>
      );
      case 'dashboard': return (
        <>
          <OperatorGate status={operatorStatus}>
            <WithdrawalStatusBanner />
          </OperatorGate>
          <DashboardView factions={factions} />
          <SentimentOverride sentiment={sentiment} />
        </>
      );
      case 'performance': return (
        <OperatorGate status={operatorStatus}><FactionPerformanceDashboard factions={factions} /></OperatorGate>
      );
      case 'table': return (
        <>
          <TableView factions={factions} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <TreasuryTransferHistory sweeps={sweeps} />
            <OperatorGate status={operatorStatus}>
              <RevenueSweepPanel />
            </OperatorGate>
          </div>
        </>
      );
      case 'operations': return (
        <OperatorGate status={operatorStatus}>
          <OperatorStatusCard email={operatorEmail} />
          <BinanceFeedPanel />
          <BinanceKeyStatusBadge />
          <IntruderScannerPanel />
          <WithdrawalErrorLog />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <CircuitBreakerPanel breakers={breakers} factions={factions} />
            <SentimentOverride sentiment={sentiment} />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SignalFeed signals={signals} />
            <AuditFeed entries={audit} />
          </div>
        </OperatorGate>
      );
      case 'signals-pro': return <SignalsPro />;
      case 'swarm': return <DeFiSwarmPanel />;
      case 'swarm-wallet': return (
        <OperatorGate status={operatorStatus}>
          <SwarmWalletSetup />
        </OperatorGate>
      );
      case 'revenue': return (
        <OperatorGate status={operatorStatus}>
          <ProfitHistory />
          <RevenueCommandCenter />
        </OperatorGate>
      );
      case 'vault': return (
        <OperatorGate status={operatorStatus}>
          <RevenueVault />
        </OperatorGate>
      );
      case 'withdrawal': return (
        <OperatorGate status={operatorStatus}>
          <WithdrawalPanel />
        </OperatorGate>
      );
      case 'roadmap': return <BillionRoadmap />;
    }
  }

  return (
    <div className="pit-shell relative min-h-screen overflow-x-clip bg-zinc-950">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-grid" />
      <div aria-hidden className="pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-cyan-500/10 blur-[120px]" />
      <div aria-hidden className="pointer-events-none absolute right-[8%] top-40 h-[280px] w-[280px] rounded-full bg-emerald-500/5 blur-[100px]" />
      <TerminalNav status={operatorStatus === 'operator' && tab !== 'play' ? <PaidJobStatus /> : null} tabs={TABS} active={tab} onSelect={switchTab}
        onSignOut={operatorStatus === 'operator' ? () => { void signOutOperator().catch(() => setSessionError('Sign-out failed.')); } : undefined} />
      {tab === 'play' ? (
        <ErrorBoundary><Suspense fallback={<p className="p-6 text-zinc-100">Loading strategy table…</p>}><PlayVault operator={operatorStatus === 'operator'} /></Suspense></ErrorBoundary>
      ) : operatorStatus !== 'operator' ? (
        <main id="main-content" className="pit-access">
          <div className="pit-access-title"><h2>{TABS.find(item => item.id === tab)?.label}</h2><a href="#play">Play the strategy table</a></div>
          <OperatorGate status={operatorStatus} allowSignup={false}>{null}</OperatorGate>
        </main>
      ) : <>
      <Header factions={factions} sweeps={sweeps} operator />
      <Suspense fallback={null}><SecurityStatusBar /></Suspense>
      <main id="main-content" className="relative mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        {sessionError && <p role="alert" className="mb-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{sessionError}</p>}
        {dataError ? (
          <div role="alert" className="mb-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {dataError}
          </div>
        ) : null}
        <div className="mega-sections">
          {TABS.map(({ id, label, icon }) => (
            <WorkspaceSection key={id} id={id} label={label} icon={icon} selected={tab === id}>
              {renderPanel(id)}
            </WorkspaceSection>
          ))}
        </div>
      </main>
      </>}

      <footer className="border-t border-zinc-800/50 bg-zinc-950 py-4">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between px-6 text-[11px] text-zinc-600">
          <span>One workspace · 17 sections</span>
          <span>Exchange data and on-chain monitoring</span>
        </div>
      </footer>
    </div>
  );
}

const oracleScreens = { ...Object.fromEntries(TABS.map(tab => [tab.id, tab.label])), play: 'Strategy Table' };
export default function App() {
  return <><Workspace /><OracleDock screens={oracleScreens} home='pit-lane' /></>;
}
