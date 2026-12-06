import type { ExchangeBalance } from "./binance.ts";

export type ExchangeResult = {
  exchange: "binance_us" | "coinbase";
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
