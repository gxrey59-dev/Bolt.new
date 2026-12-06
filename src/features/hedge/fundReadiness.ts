export type ReadinessState = "ready" | "blocked" | "unverified";

export type FundReadinessInput = {
  liveMode: boolean;
  killSwitch: boolean;
  scannerScheduled: boolean;
  maxPositionPct: number | null;
  maxDailyLossPct: number | null;
  balanceReadback: "verified" | "unavailable" | "stale";
  escrowReadback: "verified" | "unbound" | "unverified";
  investorAccounting: boolean;
  custodyControls: boolean;
};

export type FundReadinessItem = {
  id: string;
  label: string;
  state: ReadinessState;
  detail: string;
};

export type FundReadiness = {
  mode: "software_pilot";
  overall: "pilot_ready" | "blocked" | "not_a_fund";
  items: FundReadinessItem[];
  disclaimer: string;
};

const boundedPercent = (value: number | null) => value !== null && Number.isFinite(value) && value > 0 && value <= 100;

/**
 * Reports operational evidence only. It never claims legal fund formation,
 * investor solicitation, custody, profitability, or a guaranteed return.
 */
export function assessFundReadiness(input: FundReadinessInput): FundReadiness {
  const items: FundReadinessItem[] = [
    {
      id: "execution-controls",
      label: "Execution controls",
      state: input.liveMode && !input.killSwitch && input.scannerScheduled && boundedPercent(input.maxPositionPct) && boundedPercent(input.maxDailyLossPct) ? "ready" : "blocked",
      detail: input.liveMode && !input.killSwitch && input.scannerScheduled
        ? "Live mode, scanner, kill switch, and bounded loss/position limits are present."
        : "Live execution is blocked until the configured controls are verified.",
    },
    {
      id: "exchange-reconciliation",
      label: "Exchange reconciliation",
      state: input.balanceReadback === "verified" ? "ready" : input.balanceReadback === "stale" ? "unverified" : "blocked",
      detail: input.balanceReadback === "verified" ? "Operator-authenticated balances are available." : "No current verified balance snapshot is available.",
    },
    {
      id: "escrow-evidence",
      label: "Escrow evidence",
      state: input.escrowReadback === "verified" ? "ready" : input.escrowReadback === "unbound" ? "blocked" : "unverified",
      detail: input.escrowReadback === "verified" ? "Read-only chain evidence is verified." : "No verified escrow binding and reserve evidence is available.",
    },
    {
      id: "investor-accounting",
      label: "Investor accounting",
      state: input.investorAccounting ? "ready" : "blocked",
      detail: input.investorAccounting ? "Investor-level accounting evidence is configured." : "Investor ledger, statements, and capital-account controls are not configured.",
    },
    {
      id: "custody-controls",
      label: "Custody and authorization",
      state: input.custodyControls ? "ready" : "blocked",
      detail: input.custodyControls ? "Custody authorization evidence is configured." : "No custody/signing arrangement was supplied; the app does not take custody or sign transfers.",
    },
  ];
  const pilotReady = items.slice(0, 3).every(item => item.state === "ready");
  return {
    mode: "software_pilot",
    overall: pilotReady ? "pilot_ready" : "blocked",
    items,
    disclaimer: "This is a software pilot readiness report, not a legal investment fund, offering, custody service, or promise of profit.",
  };
}
