import { lazy, Suspense, useEffect, useState } from "react";
import OperatorGate from "@/components/OperatorGate";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useOperatorSession } from "@/lib/useOperatorSession";
import { OracleDock } from "@/features/oracle/OracleDock";
import PowerOverlayHost from "@/features/xmen/PowerOverlayHost";
import { screens } from "@/features/master/screens";

const Master = lazy(() => import("@/features/master/Master"));
const Practice = lazy(() => import("@/features/vault/PlayVault"));

export default function App() {
  const { status } = useOperatorSession();
  const [publicPlay, setPublicPlay] = useState(location.hash === "#play");
  useEffect(() => {
    const sync = () => setPublicPlay(location.hash === "#play");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const practice = publicPlay && status !== "operator" && status !== "loading";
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
        <OperatorGate status={status} allowSignup={false}>
          <Suspense fallback={<p role="status">Loading Pit Lane…</p>}>
            <Master />
          </Suspense>
        </OperatorGate>
      )}
    </ErrorBoundary>
  );
}
