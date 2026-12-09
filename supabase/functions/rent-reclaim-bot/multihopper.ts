// MultiHopper REST client (Deno edge runtime). No keys are ever stored here;
// the API key comes from the MULTIHOPPER_API_KEY Supabase secret at call
// time and is only ever sent to a *.multihopper.com origin.
//
// API flow (OpenAPI 3.1, https://multihopper.com/openapi.json):
//   estimate -> create -> prepare (unsigned txs) -> sign + broadcast with the
//   source wallet -> confirm-broadcast. The server holds no user keys; the
//   operator's wallet signs. Creating a transfer plans a route — it moves
//   nothing until the operator signs and broadcasts the prepare bundle.

import { resolveEndpoint, type MultihopperEndpoint } from "./fees.ts";

export interface MultihopperClient {
  endpoint: MultihopperEndpoint;
  isTestMode: boolean;
}

export function buildClient(apiKey: string): MultihopperClient | null {
  const endpoint = resolveEndpoint(apiKey);
  if (!endpoint) return null;
  return { endpoint, isTestMode: endpoint.mode === "test" };
}

export class MultihopperError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function mhFetch(
  client: MultihopperClient,
  apiKey: string,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const url = `${client.endpoint.baseUrl}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        ...(init.headers ?? {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch (cause) {
    throw new MultihopperError(
      `MultiHopper is unreachable: ${cause instanceof Error ? cause.message : "network error"}`,
      502,
    );
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    const code = err?.code ?? null;
    const message = err?.message ?? `MultiHopper request failed (HTTP ${res.status})`;
    throw new MultihopperError(message, res.status === 401 ? 401 : 502, code);
  }
  return body;
}

export async function mhEstimate(
  client: MultihopperClient,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  return mhFetch(client, apiKey, "/transfers/estimate", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function mhCreate(
  client: MultihopperClient,
  apiKey: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
): Promise<unknown> {
  return mhFetch(client, apiKey, "/transfers", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

export async function mhPrepare(
  client: MultihopperClient,
  apiKey: string,
  transferId: number,
): Promise<unknown> {
  return mhFetch(client, apiKey, `/transfers/${transferId}/prepare`, { method: "POST", body: "{}" });
}

export async function mhConfirm(
  client: MultihopperClient,
  apiKey: string,
  transferId: number,
  body: Record<string, unknown>,
): Promise<unknown> {
  return mhFetch(client, apiKey, `/transfers/${transferId}/confirm-broadcast`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function mhGet(
  client: MultihopperClient,
  apiKey: string,
  transferId: number,
): Promise<unknown> {
  return mhFetch(client, apiKey, `/transfers/${transferId}`, { method: "GET" });
}

export async function mhUsage(
  client: MultihopperClient,
  apiKey: string,
): Promise<unknown> {
  return mhFetch(client, apiKey, "/usage", { method: "GET" });
}

export async function mhChains(client: MultihopperClient, apiKey: string): Promise<unknown> {
  return mhFetch(client, apiKey, "/chains", { method: "GET" });
}

export async function mhHopLibrary(client: MultihopperClient, apiKey: string): Promise<unknown> {
  return mhFetch(client, apiKey, "/hop-library", { method: "GET" });
}
