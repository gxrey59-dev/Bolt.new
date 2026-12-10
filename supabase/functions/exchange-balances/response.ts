import type { ExchangeBalance } from "./coinbase.ts";

export type ExchangeResult = {
  exchange: "coinbase";
  status: "ready" | "unavailable";
  balances: ExchangeBalance[];
  reason?: string;
};

export function buildBalanceResponse(results: ExchangeResult[], fetchedAt: string) {
  return {
    ok: true,
    fetchedAt,
    exchanges: results,
    balances: results.flatMap(result => result.balances),
  };
}
