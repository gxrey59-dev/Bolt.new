import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brainThink, councilStatus, kindOfTask, planCouncil, sendMessage } from "../brain.mjs";
import { PROVIDERS } from "../providers.mjs";

const NO_KEYS = {}; // scrubbed env: no provider is linked, nothing is faked

function tempInbox() {
  return join(mkdtempSync(join(tmpdir(), "brain-council-")), "inbox.jsonl");
}

function readInbox(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

test("council: plan seats all 15 providers exactly once, lead/second/third distinct", () => {
  const plan = planCouncil("research the best graffiti supply drop this week");
  assert.equal(plan.status, "ok");
  assert.equal(plan.kind, "research");
  assert.equal(plan.lead, "perplexity");
  assert.equal(plan.seats.length, 15);
  const ids = plan.seats.map((s) => s.provider);
  assert.equal(new Set(ids).size, 15, "each provider seated exactly once");
  assert.deepEqual([...ids].sort(), PROVIDERS.map((p) => p.id).sort());
  assert.notEqual(plan.lead, plan.second);
  assert.notEqual(plan.lead, plan.third);
  assert.notEqual(plan.second, plan.third);
  assert.deepEqual(plan.seats.slice(0, 3).map((s) => s.provider), [plan.lead, plan.second, plan.third]);
  assert.deepEqual(plan.seats.slice(0, 3).map((s) => s.role), ["Lead", "Second", "Third"]);
  // Seat order after the top 3 is registry order.
  const rest = PROVIDERS.map((p) => p.id).filter((id) => ![plan.lead, plan.second, plan.third].includes(id));
  assert.deepEqual(plan.seats.slice(3).map((s) => s.provider), rest);
  // Lead gets the task verbatim; every seat files to the next, last to brain.
  assert.equal(plan.seats[0].prompt, "research the best graffiti supply drop this week");
  assert.match(plan.seats[1].prompt, /^Council task: /);
  assert.match(plan.seats[3].prompt, /Your seat: /);
  for (let i = 0; i < 14; i += 1) assert.equal(plan.seats[i].file_to, plan.seats[i + 1].provider);
  assert.equal(plan.seats[14].file_to, "brain");
  for (const seat of plan.seats) assert.equal(seat.file_subject, plan.council_id);
  assert.match(plan.council_id, /^council-[0-9a-z]+-[0-9a-z]{6}$/);
});

test("council: kindOfTask picks the job kind, general when nothing matches", () => {
  assert.equal(kindOfTask("research the latest news and cite sources"), "research");
  assert.equal(kindOfTask("prove the math and solve this equation"), "reasoning");
  assert.equal(kindOfTask("design a logo and poster"), "design");
  assert.equal(kindOfTask("what did I write in my lyrics"), "private");
  assert.equal(kindOfTask("fix the code, refactor this function"), "code");
  assert.equal(kindOfTask("what is trending right now"), "realtime");
  assert.equal(kindOfTask("automate this multi-step job, do it for me"), "automation");
  assert.equal(kindOfTask("write lyrics for my song"), "writing");
  assert.equal(kindOfTask("hello there"), "general");
});

test("council: trading tasks carry the live-or-paper open question, others do not", () => {
  const plan = planCouncil("should I buy this stock or sell my position");
  assert.equal(plan.open_questions.length, 1);
  assert.match(plan.open_questions[0], /Live or paper\?/);
  assert.match(plan.open_questions[0], /never assume/);
  assert.deepEqual(planCouncil("design a poster for the drop").open_questions, []);
});

test("council: minds preference picks the lead, all 15 still seated", () => {
  const plan = planCouncil("research the best graffiti supply drop this week", { minds: ["manus", "claude"] });
  assert.equal(plan.lead, "manus");
  assert.equal(plan.seats.length, 15);
  assert.equal(new Set(plan.seats.map((s) => s.provider)).size, 15);
  assert.equal(plan.seats[0].provider, "manus");
  assert.equal(plan.seats[0].role, "Lead");
  // Second/third come from scoring among the rest — perplexity still leads the rest.
  assert.equal(plan.second, "perplexity");
  // Unknown minds are ignored; a list with no valid mind falls back to scoring.
  const fallback = planCouncil("research the best graffiti supply drop this week", { minds: ["nope"] });
  assert.equal(fallback.lead, "perplexity");
});

test("council: brain_think with no keys returns 15 unlinked seats, no live text", async () => {
  const inbox = tempInbox();
  const result = await brainThink("research the best graffiti supply drop this week", { env: NO_KEYS, inboxPath: inbox });
  assert.equal(result.status, "ok");
  assert.equal(result.seats.length, 15);
  assert.equal(result.linked_count, 0);
  assert.equal(result.unlinked_count, 15);
  for (const seat of result.seats) {
    assert.equal(seat.status, "unlinked", seat.provider);
    assert.equal(seat.ready_prompt, seat.prompt);
    assert.ok(seat.website || seat.provider === "runable", `${seat.provider} needs a website or an app`);
    assert.ok(seat.how_to_link, `${seat.provider} needs how-to-link steps`);
    assert.equal(seat.answer, undefined, `${seat.provider} must not invent an answer`);
  }
  assert.match(result.synthesis_prompt, /not yet filed/);
  assert.ok(result.synthesis_prompt.includes(result.lead_name));
  assert.ok(result.synthesis_prompt.includes(result.council_id));
  // The plan message was filed in the inbox.
  const lines = readInbox(inbox);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].from, "brain");
  assert.equal(lines[0].to, "brain");
  assert.equal(lines[0].subject, result.council_id);
  const planBody = JSON.parse(lines[0].body);
  assert.equal(planBody.type, "council_plan");
  assert.equal(planBody.council_id, result.council_id);
  assert.equal(planBody.lead, result.lead);
  assert.deepEqual(planBody.seats, result.seats.map((s) => s.provider));
});

test("council: keyed Gemini (mocked fetch) yields a live answer inside brain_think", async () => {
  const inbox = tempInbox();
  const mockFetch = async (url) => {
    assert.match(url, /generativelanguage\.googleapis\.com/);
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini live answer: the drop is Friday." }] } }] }),
    };
  };
  const result = await brainThink("research the best graffiti supply drop this week", {
    env: { GEMINI_API_KEY: "test-key-never-real" },
    fetchFn: mockFetch,
    inboxPath: inbox,
  });
  const gemini = result.seats.find((s) => s.provider === "gemini");
  assert.equal(gemini.status, "linked");
  assert.equal(gemini.answer, "Gemini live answer: the drop is Friday.");
  assert.equal(result.linked_count, 2); // gemini + ai_studio share the key
  assert.equal(result.unlinked_count, 13);
  // The live answer appears in the synthesis prompt; unlinked seats do not.
  assert.ok(result.synthesis_prompt.includes("Gemini live answer: the drop is Friday."));
});

test("council: status is unknown for a council with no plan", () => {
  const inbox = tempInbox();
  const status = councilStatus("council-does-not-exist", { inboxPath: inbox });
  assert.equal(status.status, "unknown");
  assert.match(status.message, /No council plan found for council-does-not-exist/);
  assert.deepEqual(status.filed, []);
});

test("council: status tracks filed answers, next step, synthesis, and the assembled answer", async () => {
  const inbox = tempInbox();
  const thought = await brainThink("research the best graffiti supply drop this week", { env: NO_KEYS, inboxPath: inbox });
  const id = thought.council_id;

  let status = councilStatus(id, { inboxPath: inbox });
  assert.equal(status.status, "ok");
  assert.equal(status.answered_count, 0);
  assert.equal(status.ready_to_synthesize, false);
  assert.equal(status.filed.length, 0);
  assert.deepEqual(status.waiting, thought.seats.map((s) => s.provider));
  assert.match(status.next_step, new RegExp(`Ask ${thought.seats[0].provider_name} \\(Lead\\)`));
  assert.match(status.next_step, new RegExp(`subject ${id}`));
  assert.match(status.synthesis_prompt, /not yet filed/);

  // File the lead's answer; the next step moves to the second seat.
  sendMessage(
    { from: thought.seats[0].provider, to: thought.seats[1].provider, subject: id, body: "Lead answer: Friday." },
    { inboxPath: inbox },
  );
  status = councilStatus(id, { inboxPath: inbox });
  assert.equal(status.answered_count, 1);
  assert.equal(status.filed[0].provider, thought.seats[0].provider);
  assert.equal(status.filed[0].body, "Lead answer: Friday.");
  assert.match(status.next_step, new RegExp(`Ask ${thought.seats[1].provider_name} \\(Second\\)`));
  assert.equal(status.ready_to_synthesize, false);

  // File the other 14 answers; the council is ready and assembles in seat order.
  for (let i = 1; i < 15; i += 1) {
    const seat = thought.seats[i];
    sendMessage(
      { from: seat.provider, to: seat.file_to, subject: id, body: `Answer from ${seat.provider_name}.` },
      { inboxPath: inbox },
    );
  }
  status = councilStatus(id, { inboxPath: inbox });
  assert.equal(status.answered_count, 15);
  assert.equal(status.ready_to_synthesize, true);
  assert.equal(status.next_step, null);
  assert.deepEqual(status.waiting, []);
  assert.deepEqual(status.filed.map((f) => f.provider), thought.seats.map((s) => s.provider));
  for (const seat of thought.seats) {
    assert.ok(status.assembled.includes(`${seat.provider_name}:`), `assembled answer must label ${seat.provider_name}`);
  }
  assert.ok(status.assembled.includes("Lead answer: Friday."));
  assert.ok(status.assembled.includes("Answer from Claude."));
  // The synthesis prompt now carries filed answers instead of 'not yet filed'.
  // (The lead's own answer is not listed — the prompt is addressed to the lead.)
  assert.ok(status.synthesis_prompt.includes("Answer from Claude."));
  // No seat line is still "not yet filed" (the template's own parenthetical
  // mentions the phrase once — check the seat lines, not the whole text).
  assert.doesNotMatch(status.synthesis_prompt, /: not yet filed/);
});
