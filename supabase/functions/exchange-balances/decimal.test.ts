import assert from "node:assert/strict";
import { test } from "node:test";
import { addDecimal, normalizeDecimal } from "./decimal.ts";
import { isBalancesRoute } from "./route.ts";

test("normalizes decimal strings without converting through Number", () => {
  assert.equal(normalizeDecimal("0.0100"), "0.01");
  assert.equal(normalizeDecimal("12.3400"), "12.34");
  assert.equal(normalizeDecimal("0.00000001"), "0.00000001");
  assert.equal(normalizeDecimal("1e-8"), null);
});

test("adds large and tiny decimal balances exactly", () => {
  assert.equal(addDecimal("100000000000000000.99999999", "0.00000001"), "100000000000000001");
  assert.equal(addDecimal("0.00000003", "0.00000007"), "0.0000001");
});

test("only the balances route is permitted", () => {
  assert.equal(isBalancesRoute("/functions/v1/exchange-balances/balances"), true);
  assert.equal(isBalancesRoute("/functions/v1/exchange-balances/balances/"), true);
  assert.equal(isBalancesRoute("/functions/v1/exchange-balances/orders"), false);
  assert.equal(isBalancesRoute("/functions/v1/exchange-balances/withdraw"), false);
});
