// Pure helpers for the MultiHopper integration. No Deno or network imports,
// so these run under both Deno (edge function) and node (unit tests).
//
// Sources (verified 2026-12-09):
// - OpenAPI spec: https://multihopper.com/openapi.json
// - Challenge: https://superteam.fun/earn/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1/
// - Docs: https://dev-docs.multihopper.com/

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// MultiHopper fee schedule (documented, from the OpenAPI FeeEstimate schema
// and the Superteam Earn listing): customers pay a 0.5% percentage fee on
// full-rate transfers; half (0.25%) goes to the integrator atomically on
// chain. The per-hop flat charge is tiered on chain and can only be priced
// exactly by POST /transfers/estimate — it is never guessed here.
export const PERCENT_FEE_BPS = 50;
export const INTEGRATOR_SHARE_BPS = 25;

// Rent-exempt minimum (lamports) a SOL payout account must hold after fees.
// The API enforces it as MH_017; we check it up front so bad routes fail
// fast with a readable message instead of an upstream error.
export const SOL_RENT_EXEMPT_LAMPORTS = 890880n;

export const CHALLENGE = {
  name: "MultiHopper Build & Route Challenge",
  listingUrl:
    "https://superteam.fun/earn/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1/",
  // Superteam Earn listing due date (bounty boards show Jan 11, 2027 15:59 CST).
  deadlineUtc: "2027-01-11T21:59:00Z",
  winnersByUtc: "2027-01-25T00:00:00Z",
  guaranteedPoolUsd: 5000,
  maxPoolUsd: 50000,
  qualifyingVolumeUsd: 100000,
  integratorShareBps: INTEGRATOR_SHARE_BPS,
  // Verified 2026-12-09 from https://business.multihopper.com/build-and-route/:
  // the measurement window was Oct 21–Nov 30, 2026. Volume routed in
  // December 2026 does NOT count toward the $100k entry bar, and submissions
  // stay open only for products that already hit $100k in that window. This
  // app had $0 window volume, so the prize is unreachable — the live money
  // path is the 0.25% integrator share per route, which still pays.
  measurementWindow: "2026-10-21 to 2026-11-30",
  measurementWindowClosed: true,
} as const;

// Minimum principal for a native-SOL route, lamports (OpenAPI FeeEstimate.sol
// minTransferAmountLamports): the first hop must wrap at least the wSOL
// rent-exempt floor. 0 for SPL routes.
export const SOL_MIN_TRANSFER_LAMPORTS = 2_039_280n;

export type MultihopperMode = "test" | "live";

export interface MultihopperEndpoint {
  mode: MultihopperMode;
  baseUrl: string;
}

/** Resolve the API environment from a key prefix. Returns null when the key
 *  is missing or has an unknown prefix. Both base URLs were verified live
 *  2026-12-09 (unauthenticated calls return the real 401 MH_001 envelope). */
export function resolveEndpoint(apiKey: string | null | undefined): MultihopperEndpoint | null {
  if (!apiKey) return null;
  if (apiKey.startsWith("mh_test_")) {
    return { mode: "test", baseUrl: "https://devnet.multihopper.com/api/v1" };
  }
  if (apiKey.startsWith("mh_live_")) {
    return { mode: "live", baseUrl: "https://multihopper.com/api/v1" };
  }
  return null;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(value: unknown): value is string {
  return typeof value === "string" && BASE58.test(value);
}

function isU64String(value: unknown): value is string {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) return false;
  try {
    const n = BigInt(value);
    return n > 0n && n <= 18446744073709551615n;
  } catch {
    return false;
  }
}

/** Convert base units to a decimal token string without float error. */
export function amountRawToTokens(amountRaw: string, decimals: number): string {
  const raw = BigInt(amountRaw);
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const frac = raw % scale;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(decimals, "0").replace(/0+$/, "")}`;
}

export interface LocalFeeEstimate {
  source: "local";
  percentFeeBps: number;
  percentFeeRaw: string;
  integratorPercentShare: string;
  hopAmountRaw: string;
  recipientReceivesRaw: string;
  /** The per-hop flat charge is tiered on chain; only the live estimate
   *  prices it. Null here means "ask the live estimate", never zero. */
  flatFeeLamports: null;
  flatFeeNote: string;
}

/** Exact local math for the percentage half of the fee. The flat per-hop
 *  charge is deliberately not invented — see flatFeeNote.
 *
 *  The API computes the percent fee on the POST-fee hop amount, not the
 *  gross amount (OpenAPI FeeEstimate: percentFeeRaw =
 *  floor(hopAmountRaw × percentFeeBps / 10000), verified against the spec's
 *  own example numbers 2026-12-09). So the fee is the fixed point of
 *  fee = floor((amount - fee) × 50 / 10000), solved by iterating from the
 *  gross-amount fee until stable (a contraction, ~200x error shrink per
 *  step; 2-3 steps for normal amounts, up to ~7 for u64-max amounts).
 *  Charging the fee on the gross amount instead overstates it by ~0.5% of
 *  the fee (1 SOL: 5,000,000 vs the correct 4,975,124 lamports) and
 *  overstates the integrator share the same way. The integrator share is
 *  half the percent fee, floor(fee / 2). */
export function localFeeEstimate(
  amountRaw: string,
  hops: number,
): LocalFeeEstimate {
  const amount = BigInt(amountRaw);
  let percentFee = (amount * BigInt(PERCENT_FEE_BPS)) / 10000n;
  // Fixed-point iteration: each step shrinks the error ~200x, but for a
  // u64-max amount the starting error is ~4.6e14 lamports, so it needs up
  // to 7 steps to converge — the loop runs until stable, capped at 10.
  for (let i = 0; i < 10; i++) {
    const next = ((amount - percentFee) * BigInt(PERCENT_FEE_BPS)) / 10000n;
    if (next === percentFee) break;
    percentFee = next;
  }
  const integratorShare = percentFee / 2n;
  const hopAmount = amount - percentFee;
  return {
    source: "local",
    percentFeeBps: PERCENT_FEE_BPS,
    percentFeeRaw: percentFee.toString(),
    integratorPercentShare: integratorShare.toString(),
    hopAmountRaw: hopAmount.toString(),
    recipientReceivesRaw: hopAmount.toString(),
    flatFeeLamports: null,
    flatFeeNote:
      `Per-hop flat fees are tiered on chain (${hops} hops) and priced only by the live estimate. ` +
      `The 0.5% fee above is exact; the total the recipient receives will be lower once hop fees apply.`,
  };
}

export interface RouteDestination {
  wallet: string;
  amountRaw: string;
}

export interface RouteInput {
  tokenMint: string;
  amountRaw: string;
  sourceOwner: string;
  recipientWallet?: string;
  destinations?: RouteDestination[];
  hops?: number;
  arrivalSeconds?: number;
  tokenDecimals?: number;
}

/** Validate a route the way the API will, before anything is created.
 *  Returns the first problem as a plain message; throws nothing. */
export function validateRouteInput(input: RouteInput): string | null {
  if (!isSolanaAddress(input.tokenMint)) return "tokenMint is not a Solana mint address.";
  if (!isU64String(input.amountRaw)) return "amountRaw must be a positive integer string (base units).";
  if (!isSolanaAddress(input.sourceOwner)) return "sourceOwner is not a Solana wallet address.";
  if (input.tokenDecimals !== undefined) {
    if (!Number.isInteger(input.tokenDecimals) || input.tokenDecimals < 0 || input.tokenDecimals > 18) {
      return "tokenDecimals must be an integer from 0 to 18.";
    }
  }
  // Native-SOL routes need at least the wSOL rent-exempt floor as principal
  // (OpenAPI FeeEstimate.sol minTransferAmountLamports); SPL routes have no
  // minimum. Checked here so a too-small SOL route fails fast instead of
  // failing upstream after the estimate looked fine.
  if (input.tokenMint === SOL_MINT && BigInt(input.amountRaw) < SOL_MIN_TRANSFER_LAMPORTS) {
    return `SOL routes need at least ${SOL_MIN_TRANSFER_LAMPORTS} lamports (0.00203928 SOL) as principal.`;
  }
  const hops = input.hops ?? 3;
  if (!Number.isInteger(hops) || hops < 3 || hops > 10) {
    return "hops must be an integer from 3 to 10.";
  }
  if (input.arrivalSeconds !== undefined) {
    if (!Number.isInteger(input.arrivalSeconds) || input.arrivalSeconds < 60 || input.arrivalSeconds > 2592000) {
      return "arrivalSeconds must be between 60 and 2592000 (30 days).";
    }
  }
  const hasRecipient = typeof input.recipientWallet === "string" && input.recipientWallet.length > 0;
  const hasDestinations = Array.isArray(input.destinations) && input.destinations.length > 0;
  if (hasRecipient === hasDestinations) {
    return "Provide exactly one of recipientWallet or destinations.";
  }
  if (hasRecipient && !isSolanaAddress(input.recipientWallet)) {
    return "recipientWallet is not a Solana wallet address.";
  }
  if (hasDestinations) {
    const dests = input.destinations!;
    if (dests.length > 20) return "At most 20 destinations per route.";
    const seen = new Set<string>();
    let sum = 0n;
    for (const d of dests) {
      if (!isSolanaAddress(d.wallet)) return `Destination ${d.wallet} is not a Solana wallet address.`;
      if (!isU64String(d.amountRaw)) return `Destination ${d.wallet} has an invalid amountRaw.`;
      if (seen.has(d.wallet)) return `Destination ${d.wallet} appears twice.`;
      seen.add(d.wallet);
      sum += BigInt(d.amountRaw);
    }
    if (sum !== BigInt(input.amountRaw)) {
      return "Destination shares must sum to amountRaw exactly.";
    }
    // SOL payouts create the destination account: each share must stay above
    // the rent-exempt minimum after the 0.5% fee (API rule MH_017).
    if (input.tokenMint === SOL_MINT) {
      const fee = (BigInt(input.amountRaw) * BigInt(PERCENT_FEE_BPS)) / 10000n;
      const hopAmount = BigInt(input.amountRaw) - fee;
      for (const d of dests) {
        const share = (BigInt(d.amountRaw) * hopAmount) / BigInt(input.amountRaw);
        if (share < SOL_RENT_EXEMPT_LAMPORTS) {
          return `Destination ${d.wallet} would receive ${share} lamports after fees, below the ${SOL_RENT_EXEMPT_LAMPORTS} rent-exempt minimum.`;
        }
      }
    }
  }
  return null;
}
