import test from "node:test";
import assert from "node:assert/strict";
import {
  COST_GUARD,
  MUSE_GREETING,
  NEVER_SPEND_PRINCIPLE,
  acquiredVsSpent,
  acquiredVsSpentLine,
  classifyIntent,
  costGuardLine,
  describeMode,
  explainTab,
  inMemoryStore,
  museTrust,
  parseWaterfall,
  queueCouncilJob,
  recallMemory,
  recordAcquisition,
  recordApprovedSpend,
  recordMuseFeedback,
  refuseForbidden,
  rememberFact,
  runWaterfallSimulation,
  verifiedFacts,
} from "./muse.ts";

test("cost guard: Muse spends nothing and calls no providers", () => {
  assert.equal(COST_GUARD.spentUsd, 0);
  assert.equal(COST_GUARD.providerCallsMade, 0);
  assert.equal(COST_GUARD.linkedProviders, 0);
  assert.equal(COST_GUARD.autoFanOut, false);
  assert.equal(COST_GUARD.councilMode, "manual paste-and-copy");
  assert.match(costGuardLine(), /\$0\.00 spent · 0 provider calls made/);
  assert.match(costGuardLine(), /manual paste-and-copy/);
});

test("quiet mode answers from local data only, no council", () => {
  assert.match(describeMode("quiet"), /Quiet mode/);
  assert.match(describeMode("quiet"), /No council/);
  assert.match(describeMode("council"), /You paste them/);
});

test("forbidden money moves are refused, simulations are not", () => {
  assert.equal(classifyIntent("pay the sweep to Binance"), "forbidden");
  assert.equal(classifyIntent("transfer USDC to Coinbase"), "forbidden");
  assert.equal(classifyIntent("withdraw the treasury"), "forbidden");
  assert.equal(classifyIntent("sign this transaction"), "forbidden");
  assert.equal(classifyIntent("claim the escrow"), "forbidden");
  assert.equal(classifyIntent("simulate a sweep to Binance"), "simulate");
  assert.equal(classifyIntent("simulate a $100 waterfall at 2.9%"), "simulate");
  assert.match(refuseForbidden("pay the sweep"), /Can't do that/);
  assert.match(refuseForbidden("pay the sweep"), /simulate/);
});

test("simulate intent parses the waterfall and stamps it", () => {
  assert.deepEqual(parseWaterfall("simulate a $100 waterfall at 2.9%"), { grossUsdc: 100, feePct: 2.9 });
  assert.deepEqual(parseWaterfall("simulate"), { grossUsdc: 100, feePct: 2.9 });
  const out = runWaterfallSimulation("simulate a $200 waterfall at 5%");
  assert.match(out, /\[SIMULATION\]/);
  assert.match(out, /gross \$200 USDC/);
  assert.match(out, /fee 5% = \$10 USDC/);
  assert.match(out, /net \$190 USDC/);
});

test("remember / recall keeps what the operator told Muse", () => {
  const store = inMemoryStore();
  rememberFact(store, "The sweep goes to Binance.US on Base.");
  rememberFact(store, "PUBG deadline is Dec 8.");
  const hits = recallMemory(store, "sweep Binance");
  assert.equal(hits.length, 1);
  assert.match(hits[0].text, /Binance\.US/);
  assert.equal(recallMemory(store, "zzz-no-match").length, 0);
});

test("feedback is the learning loop — trust nets good minus bad", () => {
  const store = inMemoryStore();
  recordMuseFeedback(store, { provider: "claude", jobKind: "writing", outcome: "good" });
  recordMuseFeedback(store, { provider: "claude", jobKind: "writing", outcome: "good" });
  recordMuseFeedback(store, { provider: "claude", jobKind: "writing", outcome: "bad" });
  assert.deepEqual(museTrust(store), { claude: { writing: 1 } });
});

test("council jobs are drafts queued locally — never executed", () => {
  const store = inMemoryStore();
  const job = queueCouncilJob(store, { task: "Research graffiti supply drops", councilId: "council-abc", lead: "perplexity" });
  assert.equal(job.status, "queued");
  assert.equal(job.lead, "perplexity");
  assert.equal(store.get().length, 1);
  assert.match(store.get()[0].text, /Queued council job council-abc/);
});

test("explain-tab answers from the real 17-tab map", () => {
  assert.equal(classifyIntent("explain the LEDGER tab"), "explain-tab");
  const out = explainTab("explain the LEDGER tab");
  assert.match(out ?? "", /LEDGER — Vault Ledger/);
  assert.match(out ?? "", /Real ledger read-only/);
  assert.equal(explainTab("explain the weather"), null);
});

test("verified facts never claim a live connection", () => {
  const facts = verifiedFacts();
  assert.ok(facts.some((fact) => /0 linked/.test(fact)));
  assert.ok(facts.some((fact) => /never fans out/.test(fact)));
  assert.ok(facts.some((fact) => /Binance\.US|binance-us/.test(fact)));
  assert.ok(MUSE_GREETING.includes("$0 spent"));
});

test("never spend: acquired compounds, spent stays $0 unless Popeye logs it", () => {
  const store = inMemoryStore();
  recordAcquisition(store, { kind: "customer", detail: "New RISE shop visitor from the game." });
  recordAcquisition(store, { kind: "revenue", detail: "Simulated $75 name-piece checkout." });
  let summary = acquiredVsSpent(store);
  assert.equal(summary.acquired.length, 2);
  assert.equal(summary.spentUsd, 0);
  assert.equal(summary.spentCount, 0);
  assert.match(acquiredVsSpentLine(store), /Spent: \$0\.00 \(0 approved by you\)/);
  // Only an explicit operator-approved spend can move the number.
  recordApprovedSpend(store, { detail: "Test spend Popeye approved", amountUsd: 5 });
  summary = acquiredVsSpent(store);
  assert.equal(summary.spentUsd, 5);
  assert.equal(summary.spentCount, 1);
  assert.match(NEVER_SPEND_PRINCIPLE, /Never spend\. Always acquire and compound acquisition\./);
});
