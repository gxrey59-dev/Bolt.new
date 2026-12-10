import { useCallback, useEffect, useState } from "react";
import { operatorFetch } from "@/lib/operatorAuth";
import { parseWorkerStatus, type WorkerStatus } from "./godMutant";

type State = { data: WorkerStatus | null; status: "loading" | "ready" | "unavailable" };

/** Read-only view of the server worker; refreshes every 5 minutes while open. */
export function useGodMutantWorker() {
  const [state, setState] = useState<State>({ data: null, status: "loading" });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState(prior => ({ ...prior, status: "loading" }));
    void operatorFetch("god-mutant/status", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) })
      .then(async response => {
        const data = response.ok ? parseWorkerStatus(await response.json()) : null;
        if (!controller.signal.aborted) setState(data ? { data, status: "ready" } : prior => ({ data: prior.data, status: "unavailable" }));
      })
      .catch(() => { if (!controller.signal.aborted) setState(prior => ({ data: prior.data, status: "unavailable" })); });
    const timer = setTimeout(() => setRevision(value => value + 1), 5 * 60_000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [revision]);
  return { ...state, refresh: useCallback(() => setRevision(value => value + 1), []) };
}
