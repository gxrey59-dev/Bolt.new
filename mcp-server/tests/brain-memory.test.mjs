import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTrust, readMemory, recordFeedback, routeTask } from "../brain.mjs";

function tempMemory() {
  return join(mkdtempSync(join(tmpdir(), "brain-memory-")), "memory.jsonl");
}

const RESEARCH_TASK = "research the news";
// Keyword scores, no trust: grok 1 ("news"), perplexity 1 ("research").
// Registry order breaks the tie, so grok leads.

test("memory: good feedback raises a provider's rank for the same-kind task", () => {
  const plain = routeTask(RESEARCH_TASK, {});
  assert.equal(plain.provider, "grok");
  assert.equal(plain.boosts.perplexity, 0);

  const boosted = routeTask(RESEARCH_TASK, {}, { trust: { perplexity: { research: 2 } } });
  assert.equal(boosted.provider, "perplexity");
  assert.equal(boosted.boosts.perplexity, 2);
  assert.equal(boosted.scores.perplexity, 3);
  assert.match(boosted.reasons.join(" "), /Trust \+2 for research/);
});

test("memory: bad feedback lowers a provider's rank for the same-kind task", () => {
  const lowered = routeTask(RESEARCH_TASK, {}, { trust: { perplexity: { research: -3 } } });
  assert.equal(lowered.provider, "grok");
  assert.equal(lowered.boosts.perplexity, -3);
  assert.equal(lowered.scores.perplexity, -2);
  // Trust only counts where the kind matches the provider's primary kind.
  const wrongKind = routeTask(RESEARCH_TASK, {}, { trust: { grok: { research: 3 } } });
  assert.equal(wrongKind.boosts.grok, 0);
  assert.equal(wrongKind.provider, "grok");
  // The boost is clamped to +/-3.
  const clamped = routeTask(RESEARCH_TASK, {}, { trust: { perplexity: { research: 99 } } });
  assert.equal(clamped.boosts.perplexity, 3);
});

test("memory: feedback recorded in the file moves routing, then bad feedback moves it back", () => {
  const path = tempMemory();
  const good1 = recordFeedback({ council_id: "council-a", provider: "perplexity", task: RESEARCH_TASK, outcome: "good" }, { memoryPath: path });
  assert.equal(good1.status, "ok");
  assert.equal(good1.kind, "research");
  assert.deepEqual(good1.trust, { good: 1, bad: 0, net: 1, boost: 1 });
  assert.equal(good1.entry.type, "feedback");

  recordFeedback({ council_id: "council-b", provider: "perplexity", task: RESEARCH_TASK, outcome: "good", note: "nailed the sources" }, { memoryPath: path });
  const routed = routeTask(RESEARCH_TASK, {}, { memoryPath: path });
  assert.equal(routed.provider, "perplexity");

  for (let i = 0; i < 5; i += 1) {
    recordFeedback({ council_id: `council-bad-${i}`, provider: "perplexity", task: RESEARCH_TASK, outcome: "bad" }, { memoryPath: path });
  }
  const lowered = routeTask(RESEARCH_TASK, {}, { memoryPath: path });
  assert.equal(lowered.provider, "grok");
  assert.equal(lowered.boosts.perplexity, -3);
  assert.equal(loadTrust(path).perplexity.research, -3);
});

test("memory: recordFeedback validates provider and outcome", () => {
  const path = tempMemory();
  assert.equal(recordFeedback({ council_id: "c", provider: "nope", task: RESEARCH_TASK, outcome: "good" }, { memoryPath: path }).status, "invalid");
  assert.equal(recordFeedback({ council_id: "c", provider: "perplexity", task: RESEARCH_TASK, outcome: "meh" }, { memoryPath: path }).status, "invalid");
  assert.equal(recordFeedback({ council_id: "c", provider: "perplexity", task: "  ", outcome: "good" }, { memoryPath: path }).status, "invalid");
  // Nothing was written for the invalid calls.
  const mem = readMemory({}, { memoryPath: path });
  assert.equal(mem.counts.feedback, 0);
});

test("memory: feedback persists across calls and readMemory reports trust, councils, lessons", () => {
  const path = tempMemory();
  recordFeedback({ council_id: "council-1", provider: "perplexity", task: RESEARCH_TASK, outcome: "good" }, { memoryPath: path });
  recordFeedback({ council_id: "council-1", provider: "grok", task: RESEARCH_TASK, outcome: "bad" }, { memoryPath: path });
  recordFeedback({ council_id: "council-2", provider: "perplexity", task: RESEARCH_TASK, outcome: "good", note: "great sources" }, { memoryPath: path });

  const mem = readMemory({}, { memoryPath: path });
  assert.equal(mem.status, "ok");
  assert.deepEqual(mem.trust.perplexity.research, { good: 2, bad: 0, net: 2, boost: 2 });
  assert.deepEqual(mem.trust.grok.research, { good: 0, bad: 1, net: -1, boost: -1 });
  assert.equal(mem.counts.feedback, 3);
  assert.equal(mem.counts.councils, 2);
  assert.equal(mem.councils.length, 2);
  assert.equal(mem.councils[0].council_id, "council-2"); // most recent first
  assert.equal(mem.councils[1].council_id, "council-1");
  assert.equal(mem.councils[1].outcomes.length, 2);
  assert.ok(mem.lessons.some((l) => l === "Perplexity is trusted for research (2 good)."));
  assert.ok(mem.lessons.includes("great sources"));

  // Reading again returns the same entries — append-only, nothing lost.
  const again = readMemory({}, { memoryPath: path });
  assert.equal(again.counts.feedback, 3);
  assert.deepEqual(again.trust, mem.trust);

  // The raw file holds one JSON object per line.
  const lines = readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.ok(lines.every((e) => e.type === "feedback" && e.ts && e.kind === "research"));

  // A struggling provider earns the negative lesson line.
  recordFeedback({ council_id: "council-3", provider: "grok", task: RESEARCH_TASK, outcome: "bad" }, { memoryPath: path });
  const later = readMemory({}, { memoryPath: path });
  assert.ok(later.lessons.some((l) => l === "Grok struggled with research (-2)."));
});

test("memory: readMemory filters by provider, and is empty when the file is absent", () => {
  const path = tempMemory();
  const empty = readMemory({}, { memoryPath: path });
  assert.equal(empty.status, "ok");
  assert.deepEqual(empty.trust, {});
  assert.deepEqual(empty.councils, []);
  assert.deepEqual(empty.lessons, []);
  assert.deepEqual(empty.counts, { feedback: 0, councils: 0, providers: 0 });

  recordFeedback({ council_id: "council-1", provider: "perplexity", task: RESEARCH_TASK, outcome: "good" }, { memoryPath: path });
  recordFeedback({ council_id: "council-1", provider: "grok", task: RESEARCH_TASK, outcome: "good" }, { memoryPath: path });
  const only = readMemory({ provider: "grok" }, { memoryPath: path });
  assert.deepEqual(Object.keys(only.trust), ["grok"]);
  assert.equal(only.counts.feedback, 1);
  assert.equal(only.councils.length, 1);
  assert.equal(only.councils[0].outcomes.length, 1);
  assert.equal(only.councils[0].outcomes[0].provider, "grok");
});
