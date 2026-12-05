import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBalanceResponse } from "./response.ts";

test("preserves independent exchange failures", () => {
  const response = buildBalanceResponse([
    { exchange: "binance_us", status: "ready", balances: [{ exchange: "binance_us", asset: "USDT", free: "1", locked: "0", total: "1" }] },
    { exchange: "coinbase", status: "unavailable", balances: [], reason: "timeout" },
  ], "2026-12-05T12:00:00.000Z");
  assert.equal(response.ok, true);
  assert.equal(response.exchanges[0].status, "ready");
  assert.equal(response.exchanges[1].status, "unavailable");
  assert.deepEqual(response.balances.map(balance => balance.asset), ["USDT"]);
});
