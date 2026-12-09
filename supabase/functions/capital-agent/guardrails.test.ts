// Unit tests for the Capital Agent guardrails (guardrails.ts). Run by
// `npm test` (node --test with --experimental-strip-types).
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAllocationPlan,
  DEFAULT_GUARDRAILS,
} from "./guardrails.ts";

test("rounded legs sum to deployableUsd exactly (no drift)", () => {
  // 33.33/33.33/33.34 of $80 used to sum to $79.99, leaving $0.01
  // unallocated and invisible.
  const plan = buildAllocationPlan(
    100,
    [
      { venue: "jupiter-swap", pct: 33.33 },
      { venue: "kamino-lend", pct: 33.33 },
      { venue: "orca-lp", pct: 33.34 },
    ],
    DEFAULT_GUARDRAILS,
    "simulation",
  );
  const sum = plan.legs.reduce((s, l) => s + l.usd, 0);
  assert.equal(sum, plan.deployableUsd);
  assert.equal(plan.deployableUsd, 80);
  assert.equal(plan.allChecksPassed, true);
});

test("per-transaction check tests the actual sub-route amounts", () => {
  const plan = buildAllocationPlan(
    100,
    [
      { venue: "jupiter-swap", pct: 40 },
      { venue: "kamino-lend", pct: 30 },
      { venue: "orca-lp", pct: 30 },
    ],
    DEFAULT_GUARDRAILS,
    "simulation",
  );
  // $32 leg splits into 2 sub-routes of $16 each; the $24 legs are single
  // sub-routes, so the largest single sub-route is $24 — under the $25 ceiling.
  const check = plan.checks.find((c) => c.name === "Per-transaction ceiling")!;
  assert.equal(check.passed, true);
  assert.match(check.detail, /largest single sub-route \$24\.00/);
  for (const leg of plan.legs) {
    assert.ok(leg.usd / leg.subRoutes <= DEFAULT_GUARDRAILS.maxPerTxUsd + 1e-9);
  }
  assert.equal(plan.allChecksPassed, true);
});

test("a plan over the 24h ceiling fails its check and is flagged", () => {
  // Total $150 -> $130 deployable > $100 24h ceiling.
  const plan = buildAllocationPlan(
    150,
    [
      { venue: "jupiter-swap", pct: 40 },
      { venue: "kamino-lend", pct: 30 },
      { venue: "orca-lp", pct: 30 },
    ],
    DEFAULT_GUARDRAILS,
    "simulation",
  );
  const check = plan.checks.find((c) => c.name === "24h ceiling")!;
  assert.equal(check.passed, false);
  assert.match(check.detail, /\$130 vs 24h ceiling \$100/);
  assert.equal(plan.allChecksPassed, false);
  // Legs still sum exactly to deployable even on a failing plan.
  assert.equal(plan.legs.reduce((s, l) => s + l.usd, 0), plan.deployableUsd);
});

test("reserve check holds the minimum reserve", () => {
  const plan = buildAllocationPlan(
    100,
    [
      { venue: "jupiter-swap", pct: 40 },
      { venue: "kamino-lend", pct: 30 },
      { venue: "orca-lp", pct: 30 },
    ],
    DEFAULT_GUARDRAILS,
    "simulation",
  );
  assert.equal(plan.reserveUsd, 20);
  assert.equal(plan.checks.find((c) => c.name === "Reserve held")!.passed, true);
});
