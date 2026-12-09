import { operatorFetch } from "@/lib/operatorAuth";
import { lazy, useCallback, useState } from "react";
import { useVisibilityPolling } from "@/lib/useVisibilityPolling";
import type {
  TabId,
  Faction,
  Signal,
  Sweep,
  CircuitBreaker,
  Sentiment,
  AuditEntry,
} from "@/lib/types";
import OperatorGate from "@/components/OperatorGate";
import OperatorStatusCard from "@/components/OperatorStatusCard";
import Overview from "@/components/Overview";
import { useOperatorSession } from "@/lib/useOperatorSession";

const FactionGrid = lazy(() => import("@/components/FactionGrid"));
const SignalFeed = lazy(() => import("@/components/SignalFeed"));
const AuditFeed = lazy(() => import("@/components/AuditFeed"));
const WithdrawalErrorLog = lazy(
  () => import("@/components/WithdrawalErrorLog"),
);
const IntruderScannerPanel = lazy(
  () => import("@/components/IntruderScannerPanel"),
);
const BinanceKeyStatusBadge = lazy(
  () => import("@/components/BinanceKeyStatusBadge"),
);
const WithdrawalStatusBanner = lazy(
  () => import("@/components/WithdrawalStatusBanner"),
);
const DashboardView = lazy(() => import("@/components/DashboardView"));
const FactionPerformanceDashboard = lazy(
  () => import("@/components/FactionPerformanceDashboard"),
);
const SentimentOverride = lazy(() => import("@/components/SentimentOverride"));
const TableView = lazy(() => import("@/components/TableView"));
const TreasuryTransferHistory = lazy(
  () => import("@/components/TreasuryTransferHistory"),
);
const RevenueVault = lazy(() => import("@/features/vault/RevenueVault"));
const PlayVault = lazy(() => import("@/features/vault/PlayVault"));
const RevenueSweepPanel = lazy(() => import("@/components/RevenueSweepPanel"));
const BinanceFeedPanel = lazy(() => import("@/components/BinanceFeedPanel"));
const CircuitBreakerPanel = lazy(
  () => import("@/components/CircuitBreakerPanel"),
);
const LiveTradingDashboard = lazy(
  () => import("@/components/LiveTradingDashboard"),
);
const DeFiSwarmPanel = lazy(() => import("@/components/DeFiSwarmPanel"));
const SwarmWalletSetup = lazy(() => import("@/components/SwarmWalletSetup"));
const RevenueCommandCenter = lazy(
  () => import("@/components/RevenueCommandCenter"),
);
const ProfitHistory = lazy(() => import("@/components/ProfitHistory"));
const RevenueSprintDashboard = lazy(
  () => import("@/components/RevenueSprintDashboard"),
);
const DaemonCapital = lazy(() => import("@/features/daemon/DaemonCapital"));
const HedgePowerLab = lazy(() => import("@/features/hedgePowers/HedgePowerLab"));
const PowerStation = lazy(() => import("@/features/xmen/PowerStation"));
const OmniController = lazy(() => import("@/components/OmniController"));
const BillionRoadmap = lazy(() => import("@/components/BillionRoadmap"));
const WithdrawalPanel = lazy(() => import("@/components/WithdrawalPanel"));
const LiveExecutionDashboard = lazy(
  () => import("@/components/LiveExecutionDashboard"),
);

const SignalsPro = lazy(() => import("@/components/SignalsPro"));
const MultiHopperPanel = lazy(() => import("@/components/MultiHopperPanel"));
const CapitalAgentPanel = lazy(() => import("@/components/CapitalAgentPanel"));
const RentReclaimPanel = lazy(() => import("@/components/RentReclaimPanel"));

export default function WorkspacePanel({
  panel,
  switchTab,
}: {
  panel: TabId | "play";
  switchTab: (v: TabId) => void;
}) {
  const [factions, setFactions] = useState<Faction[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [sweeps, setSweeps] = useState<Sweep[]>([]);
  const [breakers, setBreakers] = useState<CircuitBreaker[]>([]);
  const [sentiment, setSentiment] = useState<Sentiment | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [dataError, setDataError] = useState("");
  const { status: operatorStatus, email: operatorEmail } = useOperatorSession();

  const fetchAll = useCallback(async () => {
    const response = await operatorFetch("binance-feed/dashboard-data", {
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(`Dashboard connection returned HTTP ${response.status}.`);
    const data = (await response.json()) as {
      factions: Faction[];
      signals: Signal[];
      sweeps: Sweep[];
      breakers: CircuitBreaker[];
      sentiment: Sentiment | null;
      audit: AuditEntry[];
    };
    setFactions(data.factions);
    setSignals(data.signals);
    setSweeps(data.sweeps);
    setBreakers(data.breakers);
    setSentiment(data.sentiment);
    setAudit(data.audit);
    setDataError("");
  }, []);

  const refreshDashboard = useCallback(async () => {
    try {
      await fetchAll();
    } catch (error) {
      setDataError(
        error instanceof Error
          ? error.message
          : "Dashboard data is unavailable.",
      );
    }
  }, [fetchAll]);

  useVisibilityPolling(
    refreshDashboard,
    10_000,
    operatorStatus === "operator" && !["play", "wolverine", "x-men", "hedge-powers", "mr-glass", "daemon-capital"].includes(panel),
  );

  function renderPanel(id: TabId) {
    switch (id) {
      case "pit-lane":
        return null;
      case "overview":
        return (
          <Overview
            operator={operatorStatus === "operator"}
            onNavigate={switchTab}
          />
        );
      case "sprint":
        return <RevenueSprintDashboard />;
      case "live":
        return (
          <OperatorGate status={operatorStatus}>
            <LiveTradingDashboard />
          </OperatorGate>
        );
      case "execution":
        return (
          <OperatorGate status={operatorStatus}>
            <LiveExecutionDashboard />
          </OperatorGate>
        );
      case "command":
        return (
          <>
            <FactionGrid factions={factions} />
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <SignalFeed signals={signals} />
              <AuditFeed entries={audit} />
            </div>
          </>
        );
      case "dashboard":
        return (
          <>
            <OperatorGate status={operatorStatus}>
              <WithdrawalStatusBanner />
            </OperatorGate>
            <DashboardView factions={factions} />
            <SentimentOverride sentiment={sentiment} />
          </>
        );
      case "performance":
        return (
          <OperatorGate status={operatorStatus}>
            <FactionPerformanceDashboard factions={factions} />
          </OperatorGate>
        );
      case "table":
        return (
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
      case "operations":
        return (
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
      case "signals-pro":
        return <SignalsPro />;
      case "swarm":
        return <DeFiSwarmPanel />;
      case "swarm-wallet":
        return (
          <OperatorGate status={operatorStatus}>
            <SwarmWalletSetup />
          </OperatorGate>
        );
      case "revenue":
        return (
          <OperatorGate status={operatorStatus}>
            <ProfitHistory />
            <RevenueCommandCenter />
          </OperatorGate>
        );
      case "vault":
        return (
          <OperatorGate status={operatorStatus}>
            <RevenueVault />
          </OperatorGate>
        );
      case "withdrawal":
        return (
          <OperatorGate status={operatorStatus}>
            <WithdrawalPanel />
          </OperatorGate>
        );
      case "daemon-capital":
        return <DaemonCapital key={operatorEmail ?? "public"} operator={operatorStatus === "operator"} />;
      case "hedge-powers":
      case "mr-glass":
        return <HedgePowerLab key={id} initialFamily={id === "mr-glass" ? "glass" : "phantom"} />;
      case "x-men":
        return <OperatorGate status={operatorStatus}><PowerStation /></OperatorGate>;
      case "wolverine":
        return <OperatorGate status={operatorStatus}><OmniController recoveryView /></OperatorGate>;
      case "roadmap":
        return <BillionRoadmap />;
      case "multihopper":
        return (
          <OperatorGate status={operatorStatus}>
            <MultiHopperPanel />
          </OperatorGate>
        );
      case "capital-agent":
        return (
          <OperatorGate status={operatorStatus}>
            <CapitalAgentPanel />
          </OperatorGate>
        );
      case "rent-reclaim":
        return (
          <OperatorGate status={operatorStatus}>
            <RentReclaimPanel />
          </OperatorGate>
        );
    }
  }

  return (
    <>
      {dataError && <p role="alert">{dataError}</p>}
      {panel === "play" ? <PlayVault operator onReturn={() => switchTab("pit-lane")} /> : renderPanel(panel)}
    </>
  );
}
