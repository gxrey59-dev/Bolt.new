import { useCallback, useEffect, useState } from "react";
import { operatorFetch } from "@/lib/operatorAuth";

export type ExchangeName = "binance_us" | "coinbase";
export type ExchangeBalance = { exchange: ExchangeName; asset: string; free: string; locked: string; total: string };
export type ExchangeReadback = {
  exchange: ExchangeName;
  status: "ready" | "unavailable";
  balances: ExchangeBalance[];
  reason?: string;
};
export type ExchangeBalancesSnapshot = { exchanges: ExchangeReadback[]; fetchedAt: string };
type Readback = { data: ExchangeBalancesSnapshot | null; status: "loading" | "ready" | "unavailable"; error: string | null };

const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
function isBalance(value: unknown): value is ExchangeBalance {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (row.exchange === "binance_us" || row.exchange === "coinbase") &&
    typeof row.asset === "string" && /^[A-Z0-9]{1,20}$/.test(row.asset) &&
    typeof row.free === "string" && decimal.test(row.free) &&
    typeof row.locked === "string" && decimal.test(row.locked) &&
    typeof row.total === "string" && decimal.test(row.total);
}

function parseSnapshot(payload: unknown): ExchangeBalancesSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = payload as Record<string, unknown>;
  if (raw.ok !== true || typeof raw.fetchedAt !== "string" || !Number.isFinite(Date.parse(raw.fetchedAt)) || !Array.isArray(raw.exchanges)) return null;
  const exchanges = raw.exchanges.filter((value): value is ExchangeReadback => {
    if (!value || typeof value !== "object") return false;
    const row = value as Record<string, unknown>;
    return (row.exchange === "binance_us" || row.exchange === "coinbase") &&
      (row.status === "ready" || row.status === "unavailable") && Array.isArray(row.balances) &&
      row.balances.every(isBalance) && (row.reason === undefined || typeof row.reason === "string");
  });
  return exchanges.length === 2 ? { exchanges, fetchedAt: raw.fetchedAt } : null;
}

export function useExchangeBalances() {
  const [revision, setRevision] = useState(0);
  const [readback, setReadback] = useState<Readback>({ data: null, status: "loading", error: null });
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setReadback(previous => ({ ...previous, status: "loading", error: null }));
    void operatorFetch("exchange-balances/balances", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(22_000)]) })
      .then(async response => {
        if (response.status === 401 || response.status === 403) throw new Error("Sign in as an operator to read exchange balances.");
        if (!response.ok) throw new Error("Exchange balances are unavailable.");
        const snapshot = parseSnapshot(await response.json());
        if (!snapshot) throw new Error("Exchange balance readback could not be verified.");
        if (!controller.signal.aborted) setReadback({ data: snapshot, status: "ready", error: null });
      })
      .catch(error => {
        if (!controller.signal.aborted) setReadback(previous => ({ data: previous.data, status: "unavailable", error: error instanceof Error ? error.message : "Exchange balances are unavailable." }));
      });
    return () => controller.abort();
  }, [revision]);

  return { ...readback, refresh };
}
