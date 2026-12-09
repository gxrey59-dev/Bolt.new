// Pure helpers for the CoinGecko execution-quality price check.
// No network, no secrets — unit-tested in pricecheck.test.ts.

export interface RouteCheckInput {
  token: "SOL" | "USDC";
  /** Amount being routed, in whole token units (e.g. 1.5 SOL). */
  amount: number;
  /** Fee charged on the route, in whole token units. */
  fee: number;
  /** Amount the recipient receives, in whole token units. */
  received: number;
  /** CoinGecko mid price for the token in USD. */
  midUsd: number;
}

export interface RouteCheckResult {
  token: string;
  amountUsd: number;
  feeUsd: number;
  receivedUsd: number;
  /** Fee as a percentage of the routed USD value. */
  feePctOfValue: number;
  /** Received as a percentage of the routed USD value. */
  receivedPctOfValue: number;
  /** Expected fee at the 0.5% MultiHopper rate, in USD. */
  expectedFeeUsd: number;
  /** |actual fee - expected fee| in USD. This is NOT ~0 for a clean route:
   *  it equals the route's flat per-hop charges (plus rounding) in USD —
   *  the percent fee is 0.5% by construction, the flat charge sits on top.
   *  ~0 only means the route had no flat fees at all. See flatFeeUsd. */
  feeDeviationUsd: number;
  /** Flat per-hop charges above the 0.5% rate, in USD. Same value as
   *  feeDeviationUsd, under the honest name: for a clean route this is the
   *  tiered per-hop charge priced by the live estimate, not an error. */
  flatFeeUsd: number;
}

export function checkRoute(input: RouteCheckInput): RouteCheckResult {
  const { token, amount, fee, received, midUsd } = input;
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("amount must be a positive number");
  if (!Number.isFinite(fee) || fee < 0) throw new Error("fee must be a non-negative number");
  if (!Number.isFinite(received) || received < 0) throw new Error("received must be a non-negative number");
  if (!Number.isFinite(midUsd) || midUsd <= 0) throw new Error("midUsd must be a positive number");
  if (fee > amount) throw new Error("fee cannot exceed amount");
  if (received > amount) throw new Error("received cannot exceed amount");
  const amountUsd = amount * midUsd;
  const feeUsd = fee * midUsd;
  const receivedUsd = received * midUsd;
  const expectedFeeUsd = amountUsd * 0.005;
  const feeDeviationUsd = Math.abs(feeUsd - expectedFeeUsd);
  return {
    token,
    amountUsd,
    feeUsd,
    receivedUsd,
    feePctOfValue: (feeUsd / amountUsd) * 100,
    receivedPctOfValue: (receivedUsd / amountUsd) * 100,
    expectedFeeUsd,
    feeDeviationUsd,
    flatFeeUsd: feeDeviationUsd,
  };
}

/** CoinGecko ids used by this function. */
export const COINGECKO_IDS = ["solana", "usd-coin"] as const;
export const COINGECKO_ID_FOR_TOKEN: Record<string, string> = {
  SOL: "solana",
  USDC: "usd-coin",
};
