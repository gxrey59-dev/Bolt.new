import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBalanceResponse } from "./response.ts";

test("preserves an unavailable exchange readback without inventing balances", () => {
  const ready = buildBalanceResponse([
    { exchange: "coinbase", status: "ready", balances: [{ exchange: "coinbase", asset: "USDC", free: "1", locked: "0", total: "1" }] },
  ], "2026-12-05T12:00:00.000Z");
  assert.equal(ready.ok, true);
  assert.deepEqual(ready.balances.map(balance => balance.asset), ["USDC"]);
  const down = buildBalanceResponse([{ exchange: "coinbase", status: "unavailable", balances: [], reason: "timeout" }], "2026-12-05T12:00:00.000Z");
  assert.equal(down.exchanges[0].status, "unavailable");
  assert.deepEqual(down.balances, []);
});
