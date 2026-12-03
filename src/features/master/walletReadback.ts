import type { Lane, LaneState } from "./store";

type Lanes = Record<Lane, LaneState>;
type Reading = { status: "unbound" | "unverified" } | {
  status: "bound"; address: string; observedAt: string; blockHash: string;
  paused: Record<Lane, boolean>;
  house: { tableLimitAtomic: number | null; walletLimitAtomic: number | null; reserveAtomic: number | null;
    costAtomic: number | null; exposureAtomic: number | null; remainingAtomic: null; autoRefundEnabled: null };
};

export function reconcileWalletReadback(router: Lanes, response: Reading | null, now = Date.now()) {
  const lanes = { ...router };
  const names = ["intake", "settlement", "queue", "payouts"] as const;
  const age = response?.status === "bound" ? now - Date.parse(response.observedAt) : NaN;
  if (response?.status !== "bound" || !Number.isFinite(age) || age < -5000 || age >= 60000 ||
      !/^0x[0-9a-f]{40}$/i.test(response.address) || !/^0x[0-9a-f]{64}$/i.test(response.blockHash) ||
      !response.house || !names.every(l => typeof response.paused?.[l] === "boolean")) {
    const unbound = response?.status === "unbound";
    for (const l of names) {
      if (!unbound || l === "settlement" || l === "payouts") lanes[l] = { ...router[l], state: "unknown" };
    }
    return { lanes, walletStatus: unbound ? "No escrow configured" : "Wallet readback unavailable", house: undefined };
  }
  for (const l of names) {
    const walletState = response.paused[l] ? "paused" : "running";
    const routerState = l === "intake" || l === "queue" ? router[l].state : router[l].held ? "paused" : "running";
    lanes[l] = { ...router[l], state: walletState === routerState ? walletState : "unknown" };
  }
  return { lanes, house: response.house, walletStatus: "Base block " + response.blockHash.slice(0, 10) };
}
