import { OracleDock } from './features/oracle/OracleDock';
import { lazy, Suspense, useState, useCallback, useEffect } from 'react';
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

const DATABASE_TABS = new Set<TabId>(['command', 'dashboard', 'performance', 'table', 'operations']);

const TABS: { id: TabId; label: string; icon: typeof Monitor }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'pit-lane', label: 'Pit Lane', icon: Activity },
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

  useEffect(() => {
    const sync = () => {
      const fromHash = tabFromHash();
      setTab(fromHash ?? 'pit-lane');
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  function switchTab(next: TabId) {
    setTab(next);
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

  const fetchAll = useCallback(async () => {
    if (tab === 'play' || !DATABASE_TABS.has(tab)) return;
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
  }, [tab]);

  const refreshDashboard = useCallback(async () => {
    try {
      await fetchAll();
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Dashboard data is unavailable.');
    }
  }, [fetchAll]);

  useVisibilityPolling(refreshDashboard, 10_000, operatorStatus === 'operator' && tab !== 'play' && DATABASE_TABS.has(tab));

  if (tab === 'play') {
    return <ErrorBoundary><Suspense fallback={<p className="p-6 text-zinc-100">Loading strategy table…</p>}><PlayVault /></Suspense></ErrorBoundary>;
  }

  if (operatorStatus !== 'operator') {
    return <main className="min-h-screen bg-zinc-950 px-4 pt-16">
      <h1 className="mx-auto mb-6 max-w-md text-2xl font-bold text-zinc-100">RISE Financial Vault</h1>
      <OperatorGate status={operatorStatus} allowSignup={false}>{null}</OperatorGate>
      <div className="mx-auto mt-4 max-w-md text-center">
        <a href="#play" className="inline-block rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-100 hover:border-pink-300">Play the strategy table</a>
      </div>
    </main>;
  }

  if (tab === 'pit-lane') {
    return <main id="main-content" className="min-h-screen bg-[#08080a] text-zinc-100">
      <ErrorBoundary><Suspense fallback={<p role="status" className="p-6">Starting cockpit…</p>}>
        <PitLane onSignOut={() => { void signOutOperator().then(() => setSessionError('')).catch(() => setSessionError('Sign-out failed. Try again.')); }} />
      </Suspense></ErrorBoundary>
      {sessionError && <p role="alert" className="p-4 text-sm text-red-300">{sessionError}</p>}
    </main>;
  }

  return (
    <div className="relative min-h-screen overflow-x-clip bg-zinc-950">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-grid" />
      <div aria-hidden className="pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-cyan-500/10 blur-[120px]" />
      <div aria-hidden className="pointer-events-none absolute right-[8%] top-40 h-[280px] w-[280px] rounded-full bg-emerald-500/5 blur-[100px]" />
      <Header factions={factions} sweeps={sweeps} operator />
      <Suspense fallback={null}><SecurityStatusBar /></Suspense>

      <nav aria-label="Workspace" className="relative z-40 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] gap-1 overflow-x-auto px-4 py-2 sm:px-6">
          {TABS.map(t => {
            const Icon = t.icon;
            const isActive = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => switchTab(t.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:px-4 ${
                  isActive
                    ? 'bg-zinc-800 text-zinc-100 shadow-inner shadow-black/40 ring-1 ring-zinc-700'
                    : 'text-zinc-500 hover:bg-zinc-900 hover:text-zinc-300'
                }`}
              >
                <Icon className={`h-4 w-4 ${isActive ? 'text-cyan-400' : ''}`} />
                {t.label}
              </button>
            );
          })}
          {(operatorStatus === 'operator' || operatorStatus === 'signed-in') && (
            <button
              onClick={() => { void signOutOperator().then(() => setSessionError('')).catch(error => setSessionError(error instanceof Error ? error.message : 'Sign-out failed. Please try again.')); }}
              className="ml-auto flex-shrink-0 rounded-lg px-4 py-2 text-xs font-medium text-zinc-500 transition-colors hover:bg-zinc-900 hover:text-zinc-300"
            >
              Sign out
            </button>
          )}
        </div>
      </nav>

      <main id="main-content" className="relative mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        {sessionError && <p role="alert" className="mb-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{sessionError}</p>}
        {dataError && DATABASE_TABS.has(tab) ? (
          <div role="alert" className="mb-5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {dataError}
          </div>
        ) : null}
        <Suspense fallback={<div className="py-24 text-center text-sm text-zinc-500">Loading workspace…</div>}>
        <ErrorBoundary key={tab}>
        <div className="space-y-8 animate-rise-in">
          {tab === 'overview' && <Overview operator={operatorStatus === 'operator'} onNavigate={switchTab} />}
          {tab === 'sprint' && (
            <RevenueSprintDashboard />
          )}

          {tab === 'live' && (
            <OperatorGate status={operatorStatus}>
              <LiveTradingDashboard />
            </OperatorGate>
          )}

          {tab === 'execution' && (
            <OperatorGate status={operatorStatus}>
              <LiveExecutionDashboard />
            </OperatorGate>
          )}

          {tab === 'command' && (
            <>
              <FactionGrid factions={factions} />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <SignalFeed signals={signals} />
                <AuditFeed entries={audit} />
              </div>
            </>
          )}

          {tab === 'dashboard' && (
            <>
              <OperatorGate status={operatorStatus}>
                <WithdrawalStatusBanner />
              </OperatorGate>
              <DashboardView factions={factions} />
              <SentimentOverride sentiment={sentiment} />
            </>
          )}

          {tab === 'performance' && (
            <OperatorGate status={operatorStatus}><FactionPerformanceDashboard factions={factions} /></OperatorGate>
          )}

          {tab === 'table' && (
            <>
              <TableView factions={factions} />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <TreasuryTransferHistory sweeps={sweeps} />
                <OperatorGate status={operatorStatus}>
                  <RevenueSweepPanel />
                </OperatorGate>
              </div>
            </>
          )}

          {tab === 'operations' && (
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
          )}

          {tab === 'signals-pro' && <SignalsPro />}

          {tab === 'swarm' && (
            <DeFiSwarmPanel />
          )}

          {tab === 'swarm-wallet' && (
            <OperatorGate status={operatorStatus}>
              <SwarmWalletSetup />
            </OperatorGate>
          )}

          {tab === 'revenue' && (
            <OperatorGate status={operatorStatus}>
              <ProfitHistory />
              <RevenueCommandCenter />
            </OperatorGate>
          )}

          {tab === 'vault' && (
            <OperatorGate status={operatorStatus}>
              <RevenueVault />
            </OperatorGate>
          )}

          {tab === 'withdrawal' && (
            <OperatorGate status={operatorStatus}>
              <WithdrawalPanel />
            </OperatorGate>
          )}

          {tab === 'roadmap' && (
            <BillionRoadmap />
          )}
        </div>
        </ErrorBoundary>
        </Suspense>
      </main>

      <footer className="border-t border-zinc-800/50 bg-zinc-950 py-4">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between px-6 text-[11px] text-zinc-600">
          <span>Smart refresh: visible tabs only</span>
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
