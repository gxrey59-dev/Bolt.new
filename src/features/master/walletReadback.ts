import type { Lane, LaneState } from "./store";

export type WalletEvidence = {
  reserve: "no_bound_escrow" | "covered" | "shortfall" | "custody_unverified";
  costQuote: "no_bound_escrow" | "signed" | "unsigned" | "expired" | "terms_mismatch" | "issuer_mismatch";
};
type Lanes = Record<Lane, LaneState>;
type Reading = { status: "unbound" | "unverified" } | {
  status: "bound"; address: string; observedAt: string; blockHash: string;
  verification?: WalletEvidence;
  paused: Record<Lane, boolean>;
  house: { tableLimitAtomic: number | null; walletLimitAtomic: number | null; reserveAtomic: number | null;
    costAtomic: number | null; exposureAtomic: number | null; remainingAtomic: null; autoRefundEnabled: null };
};

export function presentLaneStatus(
  lane: Lane, reading: LaneState | undefined, verification: WalletEvidence | undefined, stale: boolean,
) {
  const state = stale ? "unknown" : reading?.state ?? "unknown";
  const unbound = !stale && state === "unknown" && (lane === "settlement" || lane === "payouts")
    && verification?.reserve === "no_bound_escrow";
  return { state, label: unbound ? "No escrow bound" : state };
}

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
    return { lanes, escrowAddress: null, verification: unbound ? {reserve: "no_bound_escrow", costQuote: "no_bound_escrow"} as const : undefined, walletStatus: unbound ? "No escrow configured" : "Wallet readback unavailable", house: undefined };
  }
  for (const l of names) {
    const walletState = response.paused[l] ? "paused" : "running";
    const routerState = l === "intake" || l === "queue" ? router[l].state : router[l].held ? "paused" : "running";
    lanes[l] = { ...router[l], state: walletState === routerState ? walletState : "unknown" };
  }
  return { lanes, escrowAddress: response.address, verification: response.verification, house: response.house, walletStatus: "Base block " + response.blockHash.slice(0, 10) };
}
