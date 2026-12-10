// Solana JSON-RPC client for the Rent-Reclaim Bot (Deno edge runtime).
// Reads are free and need no API key: the public devnet / mainnet RPC
// endpoints are used. This file only READS chain state, plus it builds one
// UNSIGNED close-account transaction for the operator to sign — it never
// signs and never broadcasts.

import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "npm:@solana/web3.js@1.98.0";
import {
  LAMPORTS_PER_SOL,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_ACCOUNT_RENT_LAMPORTS_FALLBACK,
  TOKEN_ACCOUNT_SIZE,
  TOKEN_PROGRAM_ID,
} from "./rent.ts";

export const RPC_URLS = {
  devnet: "https://api.devnet.solana.com",
  mainnet: "https://api.mainnet-beta.solana.com",
} as const;
export type Network = keyof typeof RPC_URLS;

export class SolanaRpcError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

export function rpcUrl(network: Network): string {
  return RPC_URLS[network];
}

async function rpcCall<T>(network: Network, method: string, params: unknown[]): Promise<T> {
  let res: Response;
  try {
    res = await fetch(rpcUrl(network), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (cause) {
    throw new SolanaRpcError(
      `Solana RPC (${network}) is unreachable: ${cause instanceof Error ? cause.message : "network error"}`,
    );
  }
  const body = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { message?: string; code?: number };
  } | null;
  if (!res.ok || !body || body.error) {
    throw new SolanaRpcError(
      body?.error?.message ?? `Solana RPC request failed (HTTP ${res.status})`,
      res.status === 429 ? 429 : 502,
    );
  }
  return body.result as T;
}

export interface RpcProgramAccount {
  pubkey: string;
  account: { data: [string, string]; executable: boolean; lamports: number; owner: string };
}

/** All token accounts (SPL + Token-2022) whose owner is `wallet`.
 *  Uses getProgramAccounts with a memcmp filter on the owner field
 *  (offset 32 in the 165-byte account layout). The two program scans are
 *  independent, so they run concurrently instead of sequentially. */
export async function getTokenAccountsByOwner(
  network: Network,
  wallet: string,
): Promise<RpcProgramAccount[]> {
  const perProgram = await Promise.all(
    [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
      rpcCall<RpcProgramAccount[]>(network, "getProgramAccounts", [
        programId,
        {
          encoding: "base64",
          filters: [
            { dataSize: TOKEN_ACCOUNT_SIZE },
            { memcmp: { offset: 32, bytes: wallet } },
          ],
        },
      ]),
    ),
  );
  return perProgram.flatMap((accounts) => accounts ?? []);
}

/** Raw account info (null when the account does not exist / is closed). */
export async function getAccountInfo(
  network: Network,
  address: string,
): Promise<{ lamports: number; data: [string, string]; owner: string } | null> {
  const result = await rpcCall<{ value: { lamports: number; data: [string, string]; owner: string } | null }>(
    network,
    "getAccountInfo",
    [address, { encoding: "base64" }],
  );
  return result?.value ?? null;
}

/** Days since the account's most recent signature, or null when the account
 *  has no signatures on record. */
export async function daysSinceLastActivity(
  network: Network,
  address: string,
  nowMs: number = Date.now(),
): Promise<number | null> {
  const sigs = await rpcCall<{ signature: string; blockTime: number | null }[]>(
    network,
    "getSignaturesForAddress",
    [address, { limit: 1 }],
  );
  const blockTime = sigs?.[0]?.blockTime;
  if (!blockTime) return null;
  return (nowMs - blockTime * 1000) / 86_400_000;
}

/** Authoritative rent-exempt minimum for `dataSize` bytes. Falls back to
 *  the known 165-byte constant when the RPC lookup fails. */
export async function rentExemptMinimum(
  network: Network,
  dataSize: number = TOKEN_ACCOUNT_SIZE,
): Promise<number> {
  try {
    const lamports = await rpcCall<number>(network, "getMinimumBalanceForRentExemption", [dataSize]);
    if (typeof lamports === "number" && lamports > 0) return lamports;
  } catch {
    // Fall through to the fallback below.
  }
  if (dataSize === TOKEN_ACCOUNT_SIZE) return TOKEN_ACCOUNT_RENT_LAMPORTS_FALLBACK;
  // ~6,960 lamports per byte is the documented rent rate; only a fallback.
  return Math.ceil(dataSize * 6960);
}

/** SOL balance of a wallet, in SOL. */
export async function getSolBalance(network: Network, wallet: string): Promise<number> {
  const result = await rpcCall<{ value: number }>(network, "getBalance", [wallet]);
  return (result?.value ?? 0) / LAMPORTS_PER_SOL;
}

/**
 * Build an UNSIGNED Token Program CloseAccount transaction, base64-encoded,
 * for the operator's wallet to sign and broadcast.
 *
 * CloseAccount (instruction index 9): closes `account`, sends its rent
 * (lamports) to `destination`. Signer must be the account owner / close
 * authority — which is why only operator-owned accounts are ever prepared.
 * The transaction is built against a fresh blockhash on `network`; it moves
 * nothing until the operator signs and broadcasts it.
 */
export async function buildCloseAccountTransaction(
  network: Network,
  account: string,
  owner: string,
  destination: string,
  programId: string,
): Promise<{ transactionBase64: string; blockhash: string; account: string; destination: string; feePayer: string }> {
  const connection = new Connection(rpcUrl(network), "confirmed");
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const ix = new TransactionInstruction({
    programId: new PublicKey(programId),
    keys: [
      { pubkey: new PublicKey(account), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(destination), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(owner), isSigner: true, isWritable: false },
    ],
    data: Buffer.from([9]),
  });
  const tx = new Transaction({ feePayer: new PublicKey(owner), blockhash, lastValidBlockHeight });
  tx.add(ix);
  const serialized = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  return {
    transactionBase64: Buffer.from(serialized).toString("base64"),
    blockhash,
    account,
    destination,
    feePayer: owner,
  };
}
