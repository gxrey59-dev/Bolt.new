import assert from "node:assert/strict";
import test from "node:test";
import { askProvider, routeTask } from "../brain.mjs";
import { getProvider } from "../providers.mjs";

const ENV = { PERPLEXITY_API_KEY: "test-key-never-real" };
const NO_ENV = {};

function agentResponse(output) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ object: "response", model: "sonar", output }),
  };
}

function messageOutput(text, annotations = []) {
  return [{ type: "message", content: [{ type: "output_text", text, annotations }] }];
}

function spyFetch(respond) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return respond();
  };
  return { fn, calls };
}

test("perplexity uses the Agent API: POST /v1/agent with input + effort, no messages/model", async () => {
  const spy = spyFetch(() => agentResponse(messageOutput("The drop is Friday. [web:0]", [])));
  const r = await askProvider("perplexity", "research the best graffiti supply drop this week", { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(r.answer, "The drop is Friday. [web:0]");
  assert.equal(spy.calls.length, 1);
  assert.equal(spy.calls[0].url, "https://api.perplexity.ai/v1/agent");
  assert.equal(spy.calls[0].body.input, "research the best graffiti supply drop this week");
  assert.equal(spy.calls[0].body.effort, "fast");
  assert.equal(spy.calls[0].body.messages, undefined);
  assert.equal(spy.calls[0].body.model, undefined);
  assert.equal(spy.calls[0].init.headers.Authorization, "Bearer test-key-never-real");
});

test("perplexity parses Agent API citations from the search_results item", async () => {
  const output = [
    ...messageOutput("The drop is Friday. [web:0]"),
    {
      type: "search_results",
      results: [
        { id: "0", title: "Drop list", url: "https://example.com/drop", snippet: "Friday drop", date: "2026-12-06", last_updated: "2026-12-06", source: "web" },
      ],
    },
  ];
  const spy = spyFetch(() => agentResponse(output));
  const r = await askProvider("perplexity", "research the drop", { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(r.citations.length, 1);
  assert.equal(r.citations[0].url, "https://example.com/drop");
  assert.equal(r.citations[0].title, "Drop list");
});

test("perplexity falls back to url_citation annotations when no search_results item", async () => {
  const annotations = [{ type: "url_citation", url: "https://example.com/news", title: "News piece" }];
  const spy = spyFetch(() => agentResponse(messageOutput("Breaking news. [web:0]", annotations)));
  const r = await askProvider("perplexity", "research the news", { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(r.citations.length, 1);
  assert.equal(r.citations[0].url, "https://example.com/news");
  assert.equal(r.citations[0].source, "web");
});

test("perplexity with no key is unlinked and makes zero requests", async () => {
  const spy = spyFetch(() => agentResponse(messageOutput("must not be called")));
  const r = await askProvider("perplexity", "research the drop", { env: NO_ENV, fetchFn: spy.fn });
  assert.equal(r.status, "unlinked");
  assert.equal(r.env_var, "PERPLEXITY_API_KEY");
  assert.equal(spy.calls.length, 0);
});

test("perplexity surfaces an Agent API error instead of faking an answer", async () => {
  const spy = spyFetch(() => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { message: "Invalid API key" } }),
  }));
  const r = await askProvider("perplexity", "research the drop", { env: ENV, fetchFn: spy.fn });
  assert.equal(r.status, "error");
  assert.equal(r.http_status, 401);
  assert.match(r.message, /Invalid API key/);
  assert.equal(r.answer, undefined);
});

test("perplexity registry entry is the Agent API, and the router still picks it for research", () => {
  const p = getProvider("perplexity");
  assert.equal(p.api.kind, "perplexity-agent");
  assert.equal(p.api.url, "https://api.perplexity.ai/v1/agent");
  assert.equal(p.api.effort, "fast");
  assert.equal(routeTask("research the best graffiti supply drop this week").provider, "perplexity");
});

test("other OpenAI-compatible providers still use Chat Completions (no regression)", async () => {
  const spy = spyFetch(() => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: "DeepSeek answer." } }] }),
  }));
  const r = await askProvider("deepseek", "prove this", { env: { DEEPSEEK_API_KEY: "test-key" }, fetchFn: spy.fn });
  assert.equal(r.status, "ok");
  assert.equal(r.answer, "DeepSeek answer.");
  assert.equal(spy.calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(spy.calls[0].body.model, "deepseek-chat");
  assert.ok(Array.isArray(spy.calls[0].body.messages));
});
