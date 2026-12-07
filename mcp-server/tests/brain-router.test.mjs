import assert from "node:assert/strict";
import test from "node:test";
import { routeTask } from "../brain.mjs";

test("router sends deep reasoning and code review to DeepSeek", () => {
  const r = routeTask("prove the math behind this trade and review the code step by step");
  assert.equal(r.status, "ok");
  assert.equal(r.provider, "deepseek");
});

test("router sends current web research to Perplexity", () => {
  const r = routeTask("research the best graffiti supply drop this week");
  assert.equal(r.status, "ok");
  assert.equal(r.provider, "perplexity");
  assert.ok(r.reasons.length > 0);
});

test("router sends visual design to Microsoft Designer", () => {
  const r = routeTask("design a poster for the RISE drop for Instagram");
  assert.equal(r.provider, "microsoft_designer");
});

test("router sends private docs and lyrics to AnythingLLM, never an outside provider", () => {
  const r = routeTask("what did I write in my lyrics about running out of time — search my docs");
  assert.equal(r.provider, "anythingllm");
});

test("router sends live X/news to Grok and whole multi-step jobs to Manus", () => {
  assert.equal(routeTask("what is happening on X right now, breaking news").provider, "grok");
  assert.equal(routeTask("do the whole research report for me end to end").provider, "manus");
  assert.equal(routeTask("run this code in a sandbox and verify it works").provider, "runable");
});

test("router sends lyrics and long-form writing to Claude", () => {
  const r = routeTask("write new lyrics for my song about the ones that are gone");
  assert.equal(r.provider, "claude");
});

test("router falls back to the ChatGPT generalist when nothing matches", () => {
  const r = routeTask("hello there");
  assert.equal(r.status, "ok");
  assert.equal(r.provider, "chatgpt");
  assert.match(r.reasons[0], /generalist/);
});

test("router rejects an empty task", () => {
  assert.equal(routeTask("").status, "invalid");
  assert.equal(routeTask("   ").status, "invalid");
});
