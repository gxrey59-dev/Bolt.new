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
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  /** Operator decision on an opportunity; resolves to an error message, or null on success. */
  const decide = useCallback(async (input: { id: string; status: string; submissionUrl?: string; paidAmount?: number; paidReference?: string }) => {
    try {
      const response = await operatorFetch("god-mutant/opportunity", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return typeof body?.error === "string" ? body.error : "The update was not saved.";
      refresh();
      return null;
    } catch {
      return "The update was not saved.";
    }
  }, [refresh]);
  return { ...state, refresh, decide };
}
