// Rent-Reclaim Bot edge function — Kora operators (Superteam Nigeria).
//
// What it is: a bot that monitors accounts sponsored by a Kora node and
// safely reclaims rent SOL when those accounts are closed or eligible for
// cleanup. It scans a given Solana wallet's token accounts over the public
// JSON RPC (reads are free, no key), classifies each one, and prepares
// reclaims two ways:
//   1. Operator-owned empty token accounts: builds an UNSIGNED Token
//      Program CloseAccount transaction for the operator to sign — the
//      server never signs, never broadcasts.
//   2. MultiHopper transfer step-account rent: prepares/confirms through
//      MultiHopper POST /transfers/:id/reclaim-rent/prepare|confirm
//      (see reclaim.ts).
//
// Guards — read before enabling anything live:
// - TEST / SIMULATION BY DEFAULT. Scans and prepares move nothing.
// - Only the account OWNER (or close authority) can close a token account.
//   The bot never attempts to close an account the scanned wallet does not
//   own; those are reported as "needs-review" with the reason attached.
// - A zero-balance account must be idle 7+ days before it is "eligible".
// - Live MultiHopper reclaim is double-locked: it refuses unless BOTH the
//   RENT_RECLAIM_LIVE_ENABLED secret AND the MULTIHOPPER_LIVE_ENABLED
//   secret are exactly "true", and the caller passes { confirmReclaim: true }.
// - The listing itself is CONCLUDED (see README.md): winners were announced
//   Feb 14, 2026. This is built as a working tool, not a live submission.
// - Kill-switch / trading pause is untouched: this function never trades.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import {
  classifyAccount,
  decodeBase64,
  LISTING_URL,
  MAX_SCAN_ACCOUNTS,
  MIN_IDLE_DAYS,
  parseTokenAccount,
  summarizeScan,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  type ParsedTokenAccount,
  type ScannedAccount,
} from "./rent.ts";
import {
  buildCloseAccountTransaction,
  daysSinceLastActivity,
  getAccountInfo,
  getSolBalance,
  getTokenAccountsByOwner,
  rentExemptMinimum,
  SolanaRpcError,
  type Network,
  type RpcProgramAccount,
} from "./solana.ts";
import { mhReclaimConfirm, mhReclaimPrepare } from "./reclaim.ts";
import { isSolanaAddress } from "./fees.ts";
import { buildClient, MultihopperError } from "./multihopper.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function requireOperator(req: Request): Promise<Response | null> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return json({ error: "Operator sign-in required" }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Operator sign-in required" }, 401);
  const { data: operator, error } = await supabase
    .from("app_operators")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (error) throw new Error(`Operator check failed: ${error.message}`);
  if (!operator) return json({ error: "This account is not authorized to use the Rent-Reclaim Bot" }, 403);
  return null;
}

function readKey(): string | null {
  const key = Deno.env.get("MULTIHOPPER_API_KEY")?.trim() ?? "";
  return key.length > 0 ? key : null;
}

function liveEnabled(): boolean {
  return (
    Deno.env.get("RENT_RECLAIM_LIVE_ENABLED") === "true" &&
    Deno.env.get("MULTIHOPPER_LIVE_ENABLED") === "true"
  );
}

function mode(): "simulation" | "live" {
  return liveEnabled() ? "live" : "simulation";
}

function parseNetwork(body: Record<string, unknown>): Network {
  return body.network === "mainnet" ? "mainnet" : "devnet";
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

async function handleStatus() {
  return json({
    mode: mode(),
    multihopperConfigured: readKey() !== null,
    liveEnabled: liveEnabled(),
    listingUrl: LISTING_URL,
    listingStatus: "concluded — winners announced Feb 14, 2026 (see README.md). Built as a working tool; do not submit.",
    minIdleDays: MIN_IDLE_DAYS,
    maxScanAccounts: MAX_SCAN_ACCOUNTS,
    note: "Simulation mode: scans and unsigned close transactions only. Nothing is closed, signed, or broadcast by this server.",
  });
}

async function handleScan(req: Request) {
  const body = await readBody(req);
  const network = parseNetwork(body);
  const wallet = typeof body.wallet === "string" ? body.wallet.trim() : "";
  if (!isSolanaAddress(wallet)) {
    return json({ error: "wallet must be a valid Solana wallet address." }, 400);
  }
  try {
    const [programAccounts, solBalance, rentLamports] = await Promise.all([
      getTokenAccountsByOwner(network, wallet),
      getSolBalance(network, wallet),
      rentExemptMinimum(network),
    ]);
    const accounts: ScannedAccount[] = [];
    const sliced = programAccounts.slice(0, MAX_SCAN_ACCOUNTS);
    const parsedEntries: { entry: RpcProgramAccount; program: ScannedAccount["program"]; parsed: ParsedTokenAccount }[] = [];
    for (const entry of sliced) {
      const parsed = parseTokenAccount(decodeBase64(entry.account.data[0]));
      if (!parsed) continue;
      parsedEntries.push({
        entry,
        program: entry.account.owner === TOKEN_2022_PROGRAM_ID ? "token-2022" : "spl-token",
        parsed,
      });
    }
    // Last-activity lookups are one RPC call per zero-balance account and
    // used to run sequentially (N × ~200-500ms each — a 100-account scan
    // could take close to a minute). They are independent reads, so run
    // them in batches of 5; a single lookup failing still yields null
    // (unknown activity -> needs-review), never a failed scan.
    const ACTIVITY_CONCURRENCY = 5;
    const lastActivities = new Map<string, number | null>();
    const zeroBalance = parsedEntries.filter((p) => p.parsed.tokenBalanceRaw === 0n);
    for (let i = 0; i < zeroBalance.length; i += ACTIVITY_CONCURRENCY) {
      const batch = zeroBalance.slice(i, i + ACTIVITY_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (p) => {
          try {
            return await daysSinceLastActivity(network, p.entry.pubkey);
          } catch {
            return null;
          }
        }),
      );
      batch.forEach((p, j) => lastActivities.set(p.entry.pubkey, results[j]));
    }
    for (const { entry, program, parsed } of parsedEntries) {
      const lastActivity = parsed.tokenBalanceRaw === 0n
        ? (lastActivities.get(entry.pubkey) ?? null)
        : null;
      accounts.push(
        classifyAccount(parsed, entry.pubkey, program, wallet, entry.account.lamports, lastActivity),
      );
    }
    const summary = summarizeScan(wallet, network, accounts);
    // Best-effort persistence (table in README.md; scans work without it).
    let persisted = false;
    let persistError: string | undefined;
    const { error: scanError } = await supabase.from("rent_reclaim_scans").insert({
      wallet,
      network,
      mode: mode(),
      summary,
      sol_balance: solBalance,
    });
    if (scanError) {
      persistError = scanError.message;
    } else {
      persisted = true;
      if (accounts.length > 0) {
        await supabase.from("rent_reclaim_items").insert(
          accounts.map((a) => ({
            wallet,
            network,
            address: a.address,
            program: a.program,
            owner: a.owner,
            mint: a.mint,
            token_balance_raw: a.tokenBalanceRaw,
            state: a.state,
            rent_lamports: a.rentLamports,
            last_activity_days_ago: a.lastActivityDaysAgo,
            status: a.status,
            reason: a.reason,
          })),
        );
      }
    }
    return json({
      summary,
      solBalance,
      rentLamportsPerTokenAccount: rentLamports,
      accounts,
      truncated: programAccounts.length > MAX_SCAN_ACCOUNTS,
      persisted,
      ...(persistError ? { persistError } : {}),
    });
  } catch (cause) {
    if (cause instanceof SolanaRpcError) return json({ error: cause.message }, cause.status);
    throw cause;
  }
}

/** Build an unsigned CloseAccount transaction for one eligible account.
 *  The caller must supply the wallet that owns the account; the server
 *  re-verifies ownership and zero balance on chain before building. */
async function handlePrepareClose(req: Request) {
  const body = await readBody(req);
  const network = parseNetwork(body);
  const wallet = typeof body.wallet === "string" ? body.wallet.trim() : "";
  const account = typeof body.account === "string" ? body.account.trim() : "";
  const destination = typeof body.destination === "string" && body.destination.trim()
    ? body.destination.trim()
    : wallet;
  if (!isSolanaAddress(wallet)) return json({ error: "wallet must be a valid Solana wallet address." }, 400);
  if (!isSolanaAddress(account)) return json({ error: "account must be a valid Solana address." }, 400);
  if (!isSolanaAddress(destination)) return json({ error: "destination must be a valid Solana wallet address." }, 400);
  if (body.confirmClose !== true) {
    return json({ error: "Closing an account is irreversible. Pass { confirmClose: true } to prepare the unsigned transaction." }, 400);
  }
  try {
    const info = await getAccountInfo(network, account);
    if (!info) {
      return json({ error: "Account does not exist on chain — it is already closed; there is no rent left to reclaim.", status: "already-closed" }, 409);
    }
    const parsed = parseTokenAccount(decodeBase64(info.data[0]));
    if (!parsed) return json({ error: "Account data is not a token account." }, 400);
    if (parsed.tokenBalanceRaw > 0n) {
      return json({ error: `Account still holds ${parsed.tokenBalanceRaw} base units. Closing would destroy user funds — refused.` }, 409);
    }
    if (parsed.owner !== wallet) {
      return json({ error: "Only the account owner (or close authority) can close this account. The scanned wallet is not the owner." }, 403);
    }
    if (parsed.state !== "initialized") {
      return json({ error: `Account state is "${parsed.state}" — not a clean initialized empty account. Refused.` }, 409);
    }
    const programId = info.owner === TOKEN_2022_PROGRAM_ID ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const tx = await buildCloseAccountTransaction(network, account, wallet, destination, programId);
    return json({
      ...tx,
      program: programId === TOKEN_2022_PROGRAM_ID ? "token-2022" : "spl-token",
      rentLamports: info.lamports,
      note: "Unsigned transaction. Sign it with the owner wallet and broadcast it yourself — this server never signs or broadcasts.",
    });
  } catch (cause) {
    if (cause instanceof SolanaRpcError) return json({ error: cause.message }, cause.status);
    throw cause;
  }
}

/** Prepare a MultiHopper transfer rent reclaim (step-account rent). */
async function handleReclaimPrepare(req: Request) {
  const key = readKey();
  if (!key) {
    return json(
      {
        error: "MultiHopper is not configured",
        configured: false,
        setup: [
          "Register at https://business.multihopper.com/developers/ for an API key (Tier 1, first 500 developers).",
          "Add it as a Supabase secret named MULTIHOPPER_API_KEY (mh_test_* for devnet, mh_live_* for mainnet).",
        ],
      },
      503,
    );
  }
  const body = await readBody(req);
  const transferId = Number(body.transferId);
  if (!Number.isInteger(transferId) || transferId <= 0) {
    return json({ error: "transferId must be a positive integer." }, 400);
  }
  const client = buildClient(key);
  if (client?.endpoint.mode === "live" && !liveEnabled()) {
    return json({ error: "Live reclaim is locked. Set RENT_RECLAIM_LIVE_ENABLED and MULTIHOPPER_LIVE_ENABLED to \"true\"." }, 403);
  }
  try {
    const prepared = await mhReclaimPrepare(key, transferId, `reclaim-prepare-${transferId}-${crypto.randomUUID()}`);
    return json({ transferId, mode: mode(), prepared, note: "Sign the prepared bundle with the source wallet and broadcast it, then call reclaim-confirm. This server never signs." });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

/** Confirm a MultiHopper transfer rent reclaim after operator broadcast. */
async function handleReclaimConfirm(req: Request) {
  const key = readKey();
  if (!key) return json({ error: "MultiHopper is not configured" }, 503);
  const body = await readBody(req);
  const transferId = Number(body.transferId);
  if (!Number.isInteger(transferId) || transferId <= 0) {
    return json({ error: "transferId must be a positive integer." }, 400);
  }
  if (body.confirmReclaim !== true) {
    return json({ error: "Pass { confirmReclaim: true } to confirm a reclaim." }, 400);
  }
  const client = buildClient(key);
  if (client?.endpoint.mode === "live" && !liveEnabled()) {
    return json({ error: "Live reclaim is locked. Set RENT_RECLAIM_LIVE_ENABLED and MULTIHOPPER_LIVE_ENABLED to \"true\"." }, 403);
  }
  const signatures = (body.signatures ?? {}) as Record<string, unknown>;
  if (typeof signatures !== "object" || Object.keys(signatures).length === 0) {
    return json({ error: "signatures (broadcast evidence) is required." }, 400);
  }
  try {
    const result = await mhReclaimConfirm(
      key,
      transferId,
      signatures,
      `reclaim-confirm-${transferId}-${crypto.randomUUID()}`,
    );
    return json({ transferId, mode: mode(), result });
  } catch (cause) {
    if (cause instanceof MultihopperError) return json({ error: cause.message, code: cause.code }, cause.status);
    throw cause;
  }
}

async function handleList() {
  const { data, error } = await supabase
    .from("rent_reclaim_scans")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return json({ scans: [], persisted: false, persistError: error.message });
  return json({ scans: data ?? [], persisted: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const denied = await requireOperator(req);
    if (denied) return denied;
    const action = new URL(req.url).searchParams.get("action") ?? "status";
    switch (action) {
      case "status":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleStatus();
      case "scan":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleScan(req);
      case "prepare-close":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handlePrepareClose(req);
      case "reclaim-prepare":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleReclaimPrepare(req);
      case "reclaim-confirm":
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        return await handleReclaimConfirm(req);
      case "list":
        if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
        return await handleList();
      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
