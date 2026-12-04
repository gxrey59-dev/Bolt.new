import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";
import { pitRequest, type Status } from "@/lib/usePitStore";

import { operatorFetch } from "@/lib/operatorAuth";
import { reconcileWalletReadback, type WalletEvidence } from "./walletReadback";

export const lanes = ["intake", "settlement", "queue", "payouts"] as const;
export type Lane = (typeof lanes)[number];
export type LaneState = {
  state: "running" | "paused" | "unknown";
  held: boolean;
  changedAt: string;
};
export type Agent = {
  id: string;
  name: string;
  role: string;
  paused: boolean;
  executing: boolean;
  spendAtomic: number;
  capAtomic: number | null;
  allowlist: string[] | null;
  lastSeenAt: string | null;
  wallet?: string;
  resetAt?: string;
};
export type Job = {
  id: string;
  state: string;
  stage?: string;
  buyerWallet?: string;
  buyerId?: string;
  sellerAgentId?: string;
  endpoint?: string;
  amountAtomic?: number;
  feeAtomic?: number;
  netAtomic?: number;
  constraintsIn?: string[];
  constraintsHonored?: string[] | null;
  verifierVerdict?: string;
  predicate?: string;
  executionHash?: string;
  receiptSignature?: string;
  txHash?: string;
  refundHash?: string;
  rejectCode?: string;
  latencyMs?: number;
  confirmedExternal?: boolean;
  realizedCostAtomic?: number;
  createdAt: string;
};
export type JobEvent = { seq: number; at: string; job: Job };
export type Alert = {
  id: number;
  job_id: string | null;
  kind: string;
  message: string;
  created_at: string;
  acknowledged_at: string | null;
};
interface House {
  tableLimitAtomic: number | null;
  walletLimitAtomic: number | null;
  remainingAtomic: number | null;
  reserveAtomic: number | null;
  costAtomic: number | null;
  autoRefundEnabled: boolean | null;
  exposureAtomic: number | null;
}
interface Snapshot {
  walletStatus?: string;
  verification?: WalletEvidence;
  escrowAddress: string | null;
  house?: House;
  ownerWallet: string | null;
  lanes: Record<Lane, LaneState>;
  agents: Agent[];
  alerts: Alert[];
  recordedJobs: number;
  asOf: string;
}
interface Terms {
  feeBps: number;
  feeFloorAtomic?: string | null;
  costUpperBoundAtomic: string | null;
  escrowWallet: string | null;
  admission: string;
  minimumStakeAtomic: string;
  buyerMaxShareBps?: number | null;
  starterProfile?: { status: string; tableLimitAtomic: string; minimumReserveAtomic: string };
}
export interface Reputation {
  verifiedCalls: number;
  uniqueBuyerWallets: number;
  repeatBuyerWallets: number;
  grossUsdcAtomic: string;
}
export interface State {
  snapshot: Snapshot | null;
  events: JobEvent[];
  historyReady: boolean;
  terms: Terms | null;
  stale: boolean;
  stream: boolean;
  pack: Status["pack"];
  packReady: boolean;
  pit: Status | null;
  reputation: Reputation | null;
  error: string;
}
const initial: State = {
  snapshot: null,
  events: [],
  historyReady: false,
  terms: null,
  stale: true,
  stream: false,
  pack: null,
  packReady: false,
  pit: null,
  reputation: null,
  error: "",
};
let state = initial;
const listeners = new Set<() => void>();
function publish(update: Partial<State>) {
  state = { ...state, ...update };
  listeners.forEach((fn) => fn());
}
const sub = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
let epoch = 0;
let refresh = async () => {};
function connect() {
  const mine = ++epoch;
  let pendingRead: Promise<void> | null = null;
  let again = false;
  const alive = () => mine === epoch;
  const events = new Map<number, JobEvent>();
  const merge = (rows: JobEvent[]) => {
    let changed = false;
    for (const row of rows)
      if (
        Number.isSafeInteger(row.seq) &&
        row.job?.id &&
        !events.has(row.seq)
      ) {
        events.set(row.seq, row);
        changed = true;
      }
    if (changed && alive())
      publish({ events: [...events.values()].sort((a, b) => b.seq - a.seq) });
  };
  let loadingHistory = false,
    historyAgain = false;
  async function recover() {
    if (loadingHistory) {
      historyAgain = true;
      return;
    }
    loadingHistory = true;
    try {
      do {
        historyAgain = false;
        let before: number | undefined;
        do {
          let q = supabase
            .from("rise_console_events")
            .select("seq,at,job")
            .order("seq", { ascending: false })
            .limit(500);
          if (before !== undefined) q = q.lt("seq", before);
          const { data, error } = await q.abortSignal(
            AbortSignal.timeout(15000),
          );
          if (!alive()) return;
          if (error) throw error;
          const rows = (data ?? []) as JobEvent[];
          merge(rows);
          before = rows.length === 500 ? rows[rows.length - 1].seq : undefined;
        } while (before !== undefined);
        if (alive()) publish({ historyReady: true });
      } while (historyAgain && alive());
    } catch {
      if (alive()) publish({ historyReady: false });
    } finally {
      loadingHistory = false;
    }
  }
  function read(): Promise<void> {
    if (!alive()) return Promise.resolve();
    if (pendingRead) {
      again = true;
      return pendingRead;
    }
    pendingRead = readUntilCurrent().finally(() => {
      pendingRead = null;
    });
    return pendingRead;
  }
  async function readUntilCurrent() {
    try {
      do {
        again = false;
        const [{ data, error }, wallet] = await Promise.all([
          supabase.rpc("rise_console_snapshot").abortSignal(AbortSignal.timeout(9000)),
          operatorFetch("rise-wallet-state", { cache: "no-store", signal: AbortSignal.timeout(6500) })
            .then(r => r.ok ? r.json() : null).catch(() => null),
        ]);
        if (!alive()) return;
        if (
          error ||
          !data?.lanes ||
          !Array.isArray(data.agents) ||
          !Array.isArray(data.alerts)
        )
          throw Error("Console readback unavailable");
        publish({ snapshot: { ...data, ...reconcileWalletReadback(data.lanes, wallet) }, stale: false, error: "" });
      } while (again && alive());
    } catch {
      if (alive())
        publish({ stale: true, error: "Server readback unavailable" });
    }
  }
  async function offers() {
    await Promise.all([
      fetch(
        import.meta.env.VITE_SUPABASE_URL +
          "/functions/v1/agent-merchant/manifest",
        { cache: "no-store", signal: AbortSignal.timeout(9000) },
      )
        .then(async (r) => {
          if (!r.ok) throw Error();
          const t = (await r.json()).verifiedJobs;
          if (t?.chainId !== 8453 || !Number.isInteger(t.feeBps) || t.feeBps < 0 || t.feeBps > 10000 ||
            (t.admission !== "open" && t.admission !== "closed")) throw Error();
          if (alive()) publish({ terms: t });
        })
        .catch(() => {
          if (alive()) publish({ terms: null });
        }),
      pitRequest<Status>()
        .then((s) => {
          if (alive()) publish({ pack: s.pack, packReady: true, pit: s });
        })
        .catch(() => {
          if (alive()) publish({ pack: null, packReady: false, pit: null });
        }),
      fetch(import.meta.env.VITE_SUPABASE_URL + "/functions/v1/agent-merchant/reputation", {
        cache: "no-store", signal: AbortSignal.timeout(9000),
      }).then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (data.network !== "eip155:8453" || data.asset !== "USDC" || data.assetDecimals !== 6 ||
          ![data.verifiedCalls, data.uniqueBuyerWallets, data.repeatBuyerWallets].every(n => Number.isSafeInteger(n) && n >= 0) ||
          data.uniqueBuyerWallets > data.verifiedCalls || data.repeatBuyerWallets > data.uniqueBuyerWallets ||
          typeof data.grossUsdcAtomic !== "string" || !/^\d{1,30}$/.test(data.grossUsdcAtomic)) throw Error();
        const { verifiedCalls, uniqueBuyerWallets, repeatBuyerWallets, grossUsdcAtomic } = data;
        if (alive()) publish({ reputation: { verifiedCalls, uniqueBuyerWallets, repeatBuyerWallets, grossUsdcAtomic } });
      }).catch(() => {
        if (alive()) publish({ reputation: null });
      }),
    ]);
  }
  refresh = read;
  void read();
  void recover();
  void offers();
  const channel = supabase
    .channel("rise-master-console")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "rise_console_events" },
      (payload) => {
        if (alive()) merge([payload.new as JobEvent]);
      },
    )
    .subscribe((s) => {
      if (alive()) {
        publish({ stream: s === "SUBSCRIBED" });
        if (s === "SUBSCRIBED") void recover();
      }
    });
  const poll = window.setInterval(() => {
    if (!document.hidden) {
      void read();
      if (!state.stream || !state.historyReady) void recover();
    }
  }, 5000);
  const slow = window.setInterval(() => {
    if (!document.hidden) void offers();
  }, 60000);
  const wake = () => {
    if (!document.hidden) {
      void read();
      void recover();
      void offers();
    }
  };
  document.addEventListener("visibilitychange", wake);
  return () => {
    ++epoch;
    clearInterval(poll);
    clearInterval(slow);
    document.removeEventListener("visibilitychange", wake);
    void supabase.removeChannel(channel);
    refresh = async () => {};
    publish(initial);
  };
}
export function useConsole() {
  const snapshot = useSyncExternalStore(sub, () => state);
  useEffect(connect, []);
  return snapshot;
}
export async function control(action: string, args: Record<string, unknown>) {
  const { error } = await supabase
    .rpc("rise_console_control", { action, args })
    .abortSignal(AbortSignal.timeout(12000));
  if (error) throw Error(error.message);
  await refresh();
}
const checkoutKeys = new Map<number,string>();
export async function checkout(units: 100 | 500 = 100) {
  const checkoutKey = checkoutKeys.get(units) ?? crypto.randomUUID();
  checkoutKeys.set(units, checkoutKey);
  const { url } = await pitRequest<{ url: string }>({
    action: "pack",
    key: checkoutKey, units,
  });
  const dest = new URL(url);
  if (
    dest.origin !== "https://checkout.stripe.com" ||
    dest.username ||
    dest.password
  )
    throw Error("Unrecognized checkout destination");
  checkoutKeys.delete(units);
  location.assign(dest.href);
}
