// MultiHopper reclaim-rent client (Deno edge runtime).
//
// MultiHopper's own rent reclaim is scoped to ITS transfers: when a routed
// transfer closes its on-chain step accounts, the locked rent can be
// reclaimed back to the sender via
//   POST /api/v1/transfers/:id/reclaim-rent/prepare
//   POST /api/v1/transfers/:id/reclaim-rent/confirm
// (OpenAPI 3.1, https://multihopper.com/openapi.json; docs at
// https://dev-docs.multihopper.com/api-reference/transfers/get — the Get
// Transfer response exposes `recovery.reclaimable` / `reclaimableLamports`,
// and the webhook `transfer.rent_reclaimed` fires when rent comes back.)
// Error MH_082 ("nothing to reclaim") means the transfer has no
// reclaimable rent. This is NOT a general "close any Solana account"
// endpoint: arbitrary token accounts are closed by their owner through the
// Token Program CloseAccount instruction built in solana.ts.
//
// The transport mirrors supabase/functio./multihopper.ts
// (same base URLs via resolveEndpoint, same x-api-key header, same error
// envelope). Only the two reclaim endpoints live here because the shared
// client does not expose them.

import { buildClient, MultihopperError } from "./multihopper.ts";

async function mhReclaimFetch(
  apiKey: string,
  path: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
): Promise<unknown> {
  const client = buildClient(apiKey);
  if (!client) throw new MultihopperError("MultiHopper API key is missing or has an unknown prefix.", 401);
  const url = `${client.endpoint.baseUrl}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch (cause) {
    throw new MultihopperError(
      `MultiHopper is unreachable: ${cause instanceof Error ? cause.message : "network error"}`,
      502,
    );
  }
  const responseBody: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (responseBody as { error?: { code?: string; message?: string } } | null)?.error;
    throw new MultihopperError(
      err?.message ?? `MultiHopper request failed (HTTP ${res.status})`,
      res.status === 401 ? 401 : 502,
      err?.code ?? null,
    );
  }
  return responseBody;
}

/** Prepare a rent reclaim for a MultiHopper transfer. Returns the unsigned
 *  bundle the operator must sign — nothing is reclaimed by this call. */
export async function mhReclaimPrepare(
  apiKey: string,
  transferId: number,
  idempotencyKey: string,
): Promise<unknown> {
  return mhReclaimFetch(apiKey, `/transfers/${transferId}/reclaim-rent/prepare`, {}, idempotencyKey);
}

/** Confirm a prepared reclaim after the operator signed + broadcast the
 *  bundle. `signatures` is the operator-supplied broadcast evidence. */
export async function mhReclaimConfirm(
  apiKey: string,
  transferId: number,
  signatures: Record<string, unknown>,
  idempotencyKey: string,
): Promise<unknown> {
  return mhReclaimFetch(
    apiKey,
    `/transfers/${transferId}/reclaim-rent/confirm`,
    { signatures },
    idempotencyKey,
  );
}
