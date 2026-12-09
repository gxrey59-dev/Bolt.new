import test from "node:test";
import assert from "node:assert/strict";
import { checkRoute } from "./pricecheck.ts";

function approx(actual: number, expected: number, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < eps, `expected ${actual} ≈ ${expected}`);
}

test("route check: 0.5% fee is exact at any price", () => {
  const r = checkRoute({ token: "SOL", amount: 10, fee: 0.05, received: 9.95, midUsd: 60.52 });
  approx(r.amountUsd, 605.2);
  approx(r.feeUsd, 3.026);
  approx(r.feePctOfValue, 0.5);
  approx(r.receivedPctOfValue, 99.5);
  approx(r.feeDeviationUsd, 0);
});

test("route check: USDC at $1", () => {
  const r = checkRoute({ token: "USDC", amount: 100, fee: 0.5, received: 99.5, midUsd: 1 });
  approx(r.amountUsd, 100);
  approx(r.feeUsd, 0.5);
  approx(r.feePctOfValue, 0.5);
});

test("route check: flat hop fees show as the deviation, not an error", () => {
  // A clean route with a 0.01 SOL flat hop fee on top of the 0.5% rate:
  // the deviation is exactly the flat fee in USD ($0.6052), not ~0.
  const r = checkRoute({ token: "SOL", amount: 10, fee: 0.06, received: 9.94, midUsd: 60.52 });
  approx(r.feePctOfValue, 0.6);
  approx(r.feeDeviationUsd, 0.6052, 1e-9);
  approx(r.flatFeeUsd, r.feeDeviationUsd);
});

test("route check: rejects bad inputs", () => {
  assert.throws(() => checkRoute({ token: "SOL", amount: 0, fee: 0, received: 0, midUsd: 60 }), /amount/);
  assert.throws(() => checkRoute({ token: "SOL", amount: 1, fee: -1, received: 1, midUsd: 60 }), /fee/);
  assert.throws(() => checkRoute({ token: "SOL", amount: 1, fee: 0, received: 1, midUsd: 0 }), /midUsd/);
  assert.throws(() => checkRoute({ token: "SOL", amount: 1, fee: 1.5, received: 1, midUsd: 60 }), /fee cannot exceed amount/);
  assert.throws(() => checkRoute({ token: "SOL", amount: 1, fee: 0, received: 1.5, midUsd: 60 }), /received cannot exceed amount/);
});
