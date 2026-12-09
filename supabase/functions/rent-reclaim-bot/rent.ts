// Pure helpers for the Rent-Reclaim Bot (Kora operators).
// No Deno or network imports, so this file runs under Deno (edge function)
// and under node (unit tests).
//
// Solana rent, in one paragraph: every account must hold a minimum SOL
// balance ("rent-exempt minimum") to exist — about 0.00696 SOL per kilobyte.
// When a Kora node sponsors account creation it pays that deposit; the SOL
// stays locked in the new account until the account is closed. Closing a
// token account returns its rent to a destination the closer chooses — but
// only the account OWNER (or its designated close authority) can close it.
// The operator who paid the rent cannot close someone else's account. That
// is the central honesty constraint of this bot (see README.md).

export const LISTING_URL =
  "https://superteam.fun/earn/listing/beginner-developer-challenge-automated-rent-reclaim-bot-for-kora-operators";
export const KORA_OPERATOR_DOCS = "https://launch.solana.com/docs/kora/operators";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** SPL token account data length (bytes). */
export const TOKEN_ACCOUNT_SIZE = 165;
/** Fallback rent-exempt minimum for a 165-byte token account, lamports.
 *  Only used if the RPC rent-exemption lookup fails — the live lookup is
 *  authoritative. 2,039,280 lamports = 0.00203928 SOL. */
export const TOKEN_ACCOUNT_RENT_LAMPORTS_FALLBACK = 2_039_280;
/** Lamports per SOL. */
export const LAMPORTS_PER_SOL = 1_000_000_000;
/** An account must sit empty and idle at least this long before the bot
 *  calls it eligible — mirrors the 7-day rule used by community Kora bots. */
export const MIN_IDLE_DAYS = 7;
/** Bound how many token accounts a single scan inspects. */
export const MAX_SCAN_ACCOUNTS = 100;

export type ReclaimStatus =
  | "eligible" // zero balance, operator is owner, idle >= 7 days
  | "needs-review" // zero balance but too fresh, or age unknown
  | "active" // still holds tokens — never touch
  | "already-closed"; // account no longer exists on chain

export interface ScannedAccount {
  address: string;
  program: "spl-token" | "token-2022";
  owner: string;
  mint: string;
  tokenBalanceRaw: string;
  state: "initialized" | "uninitialized" | "frozen" | "unknown";
  rentLamports: number;
  rentSol: number;
  lastActivityDaysAgo: number | null;
  status: ReclaimStatus;
  reason: string;
}

export interface ScanSummary {
  wallet: string;
  network: "devnet" | "mainnet";
  accountsFound: number;
  activeAccounts: number;
  eligibleAccounts: number;
  needsReviewAccounts: number;
  alreadyClosedAccounts: number;
  reclaimableLamports: number;
  reclaimableSol: number;
  lockedLamports: number;
  lockedSol: number;
}

/** Decode base64 account data the way the Solana RPC returns it. */
export function decodeBase64(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Read a little-endian u64 at `offset` as a BigInt. */
export function readU64LE(bytes: Uint8Array, offset: number): bigint {
  let n = 0n;
  for (let i = 0; i < 8; i++) n |= BigInt(bytes[offset + i] ?? 0) << BigInt(8 * i);
  return n;
}

/** Base58-encode bytes (token account mint/owner fields). No dependencies. */
const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  let out = "";
  while (num > 0n) {
    const mod = Number(num % 58n);
    num /= 58n;
    out = B58_ALPHABET[mod] + out;
  }
  return "1".repeat(zeros) + out;
}

export interface ParsedTokenAccount {
  mint: string;
  owner: string;
  tokenBalanceRaw: bigint;
  state: ScannedAccount["state"];
}

/**
 * Parse SPL token account data (165 bytes):
 *   mint 0..32, owner 32..64, amount u64 LE at 64, state u8 at 108
 *   (0 uninitialized, 1 initialized, 2 frozen).
 * Returns null when the data is not a token account.
 */
export function parseTokenAccount(bytes: Uint8Array): ParsedTokenAccount | null {
  if (bytes.length < 109) return null;
  const stateByte = bytes[108];
  return {
    mint: base58Encode(bytes.slice(0, 32)),
    owner: base58Encode(bytes.slice(32, 64)),
    tokenBalanceRaw: readU64LE(bytes, 64),
    state: stateByte === 1 ? "initialized" : stateByte === 2 ? "frozen" : stateByte === 0 ? "uninitialized" : "unknown",
  };
}

/** Classify one parsed token account into a reclaim decision. */
export function classifyAccount(
  parsed: ParsedTokenAccount,
  address: string,
  program: ScannedAccount["program"],
  scannedWallet: string,
  rentLamports: number,
  lastActivityDaysAgo: number | null,
): ScannedAccount {
  const base = {
    address,
    program,
    owner: parsed.owner,
    mint: parsed.mint,
    tokenBalanceRaw: parsed.tokenBalanceRaw.toString(),
    state: parsed.state,
    rentLamports,
    rentSol: rentLamports / LAMPORTS_PER_SOL,
    lastActivityDaysAgo,
  };
  if (parsed.tokenBalanceRaw > 0n) {
    return {
      ...base,
      status: "active",
      reason: `Holds ${parsed.tokenBalanceRaw} base units — closing would destroy user funds. Never reclaim.`,
    };
  }
  if (parsed.state !== "initialized") {
    return {
      ...base,
      status: "needs-review",
      reason: `Zero balance but account state is "${parsed.state}" — not a clean initialized empty account.`,
    };
  }
  if (parsed.owner !== scannedWallet) {
    return {
      ...base,
      status: "needs-review",
      reason: "Zero balance, but the scanned wallet is not the account owner — only the owner or close authority can close it.",
    };
  }
  if (lastActivityDaysAgo === null) {
    return {
      ...base,
      status: "needs-review",
      reason: "Zero balance and operator-owned, but last activity is unknown — confirm it is truly idle before closing.",
    };
  }
  if (lastActivityDaysAgo < MIN_IDLE_DAYS) {
    return {
      ...base,
      status: "needs-review",
      reason: `Zero balance and operator-owned, but last activity was ${lastActivityDaysAgo.toFixed(1)} days ago (needs ${MIN_IDLE_DAYS}+ days idle).`,
    };
  }
  return {
    ...base,
    status: "eligible",
    reason: `Zero balance, operator-owned, idle ${lastActivityDaysAgo.toFixed(1)} days — safe to close; rent returns to the operator treasury.`,
  };
}

/** Summarize a scan. Only "eligible" accounts count as reclaimable. */
export function summarizeScan(
  wallet: string,
  network: "devnet" | "mainnet",
  accounts: ScannedAccount[],
): ScanSummary {
  let reclaimable = 0;
  let locked = 0;
  for (const a of accounts) {
    if (a.status === "eligible") reclaimable += a.rentLamports;
    else if (a.status === "active" || a.status === "needs-review") locked += a.rentLamports;
  }
  return {
    wallet,
    network,
    accountsFound: accounts.length,
    activeAccounts: accounts.filter((a) => a.status === "active").length,
    eligibleAccounts: accounts.filter((a) => a.status === "eligible").length,
    needsReviewAccounts: accounts.filter((a) => a.status === "needs-review").length,
    alreadyClosedAccounts: accounts.filter((a) => a.status === "already-closed").length,
    reclaimableLamports: reclaimable,
    reclaimableSol: reclaimable / LAMPORTS_PER_SOL,
    lockedLamports: locked,
    lockedSol: locked / LAMPORTS_PER_SOL,
  };
}
