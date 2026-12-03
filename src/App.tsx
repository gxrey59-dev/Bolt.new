import { lazy, Suspense, useEffect, useState } from "react";
import OperatorGate from "@/components/OperatorGate";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useOperatorSession } from "@/lib/useOperatorSession";
import { OracleDock } from "@/features/oracle/OracleDock";
import { screens } from "@/features/master/screens";

const Master = lazy(() => import("@/features/master/Master"));
const Deck = lazy(() => import("./features/master/Deck"));
const Practice = lazy(() => import("@/features/vault/PlayVault"));

export default function App() {
  const { status } = useOperatorSession();
  const [deckOpen, setDeckOpen] = useState(false);
  const [publicPlay, setPublicPlay] = useState(location.hash === "#play");
  useEffect(() => {
    const sync = () => setPublicPlay(location.hash === "#play");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return (
    <ErrorBoundary>
      <Suspense fallback={<p role="status">Loading Pit Lane…</p>}>
        {publicPlay && status !== "operator" && status !== "loading" ? (
          <>
            <Practice operator={false} />
            <OracleDock screens={screens} home="play" />
          </>
        ) : (
          <OperatorGate status={status} allowSignup={false}>
            {deckOpen
              ? <Deck onExit={() => setDeckOpen(false)} />
              : <Master onOpenDeck={() => setDeckOpen(true)} />}
          </OperatorGate>
        )}
      </Suspense>
    </ErrorBoundary>
  );
}
