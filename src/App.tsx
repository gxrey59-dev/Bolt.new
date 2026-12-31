import { lazy, Suspense, useEffect, useState } from "react";
import OperatorGate from "@/components/OperatorGate";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useOperatorSession } from "@/lib/useOperatorSession";
import { OracleDock } from "@/features/oracle/OracleDock";
import PowerOverlayHost from "@/features/xmen/PowerOverlayHost";
import { screens } from "@/features/master/screens";

const DaemonCapital = lazy(() => import("@/features/daemon/DaemonCapital"));
const HedgePowerLab = lazy(() => import("@/features/hedgePowers/HedgePowerLab"));
const Master = lazy(() => import("@/features/master/Master"));
const RiseStorefront = lazy(() => import("@/features/storefront/RiseStorefront"));
const Overseer = lazy(() => import("@/features/overseer/Overseer"));
const Practice = lazy(() => import("@/features/vault/PlayVault"));
const SignalsPro = lazy(() => import("@/components/SignalsPro"));

export default function App() {
  const { status, retry } = useOperatorSession();
  const [route, setRoute] = useState(location.hash);
  useEffect(() => {
    const sync = () => setRoute(location.hash);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  if (route === "#shop") return (
    <ErrorBoundary label="RISE storefront" resetKey={route}>
      <Suspense fallback={<main style={{ minHeight: "100vh", background: "#090909", color: "#f2f0eb", padding: 32 }}>Loading RISE…</main>}>
        <RiseStorefront />
      </Suspense>
    </ErrorBoundary>
  );
  const publicView = status === "signed-out" || status === "signed-in";
  const practice = route === "#play" && publicView;
  if (route === "#signals-pro" && publicView) return (
    <ErrorBoundary label="Signals Pro" resetKey={route}>
      <main>
        <Suspense fallback={<p role="status">Loading Signals Pro…</p>}>
          <SignalsPro />
        </Suspense>
        <a href="#" className="public-arena-link">Back to RISE Pit Lane</a>
      </main>
    </ErrorBoundary>
  );
  if (route === "#daemon-capital" && publicView) return (
    <ErrorBoundary label="Daemon Capital">
      <main><Suspense fallback={<p role="status">Loading Daemon Capital…</p>}><DaemonCapital /></Suspense></main>
    </ErrorBoundary>
  );
  if ((route === "#hedge-powers" || route === "#mr-glass") && publicView) return (
    <ErrorBoundary label="Hedge Powers" resetKey={route}>
      <main>
        <Suspense fallback={<p role="status">Loading hedge powers…</p>}>
          <HedgePowerLab key={route} initialFamily={route === "#mr-glass" ? "glass" : "phantom"} />
        </Suspense>
        <a href="#play" className="public-arena-link">Open Strategy Table</a>
      </main>
    </ErrorBoundary>
  );
  if (route === "#overseer") return (
    <ErrorBoundary label="Vault Overseer">
      <OperatorGate status={status} onRetry={retry} allowSignup={false}>
        <Suspense fallback={<p role="status">Loading Vault Overseer…</p>}>
          <Overseer operator={status === "operator"} />
        </Suspense>
      </OperatorGate>
    </ErrorBoundary>
  );
  return (
    <ErrorBoundary label="Pit Lane" resetKey={practice ? "practice" : status}>
      {practice ? (
        <>
          <ErrorBoundary label="Strategy Table">
            <Suspense fallback={<p role="status">Loading Strategy Table…</p>}>
              <Practice operator={false} />
            </Suspense>
          </ErrorBoundary>
          <PowerOverlayHost publicPractice />
          <ErrorBoundary label="Oracle">
            <OracleDock screens={screens} home="play" />
          </ErrorBoundary>
        </>
      ) : (
        <OperatorGate status={status} onRetry={retry} allowSignup={false}>
          <Suspense fallback={<p role="status">Loading Pit Lane…</p>}>
            <Master />
          </Suspense>
        </OperatorGate>
      )}
    </ErrorBoundary>
  );
}
