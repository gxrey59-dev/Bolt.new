import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROVIDERS } from "../providers.mjs";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");

class RpcClient {
  constructor(env) {
    this.child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"], env: env ?? process.env });
    this.buf = "";
    this.nextId = 1;
    this.pending = new Map();
    this.child.stdout.on("data", (chunk) => {
      this.buf += chunk.toString();
      let idx;
      while ((idx = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        const waiting = this.pending.get(msg.id);
        if (waiting) { this.pending.delete(msg.id); waiting(msg); }
      }
    });
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No reply to ${method} in 10s`)), 10_000);
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  notify(method, params) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  close() {
    this.child.kill("SIGTERM");
  }
}

test("stdio: initialize handshake, ping, and tools/list with all 32 tools", async () => {
  const client = new RpcClient();
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-driver", version: "0.0.0" },
    });
    assert.equal(init.result.protocolVersion, "2024-11-05");
    assert.equal(init.result.serverInfo.name, "neural-savant");
    assert.ok(init.result.capabilities.tools);
    client.notify("notifications/initialized");
    const ping = await client.request("ping");
    assert.deepEqual(ping.result, {});

    const list = await client.request("tools/list");
    const names = list.result.tools.map((t) => t.name);
    assert.equal(names.length, 32, `expected 32 tools, got ${names.length}: ${names.join(", ")}`);
    for (const p of PROVIDERS) {
      assert.ok(names.includes(`ask_${p.id}`), `missing tool ask_${p.id}`);
    }
    for (const name of ["brain_route", "brain_ask", "brain_think", "brain_council", "brain_council_status", "brain_feedback", "brain_memory", "brain_send", "brain_broadcast", "brain_inbox", "brain_status",
      "app_snapshot", "app_pause_all", "app_resume_all", "app_switch_tab", "app_open_console", "app_open_empire"]) {
      assert.ok(names.includes(name), `missing tool ${name}`);
    }

    const resources = await client.request("resources/list");
    assert.ok(resources.result.resources.some((r) => r.uri === "brain://providers"));
    assert.ok(resources.result.resources.some((r) => r.uri === "brain://memory"));
    assert.ok(resources.result.resources.some((r) => r.uri === "app://links"));
  } finally {
    client.close();
  }
});

test("stdio: brain_status, brain_route, app_pause_all refusal, app_switch_tab", async () => {
  const client = new RpcClient();
  try {
    await client.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    const status = await client.request("tools/call", { name: "brain_status", arguments: {} });
    const statusText = status.result.content[0].text;
    const parsed = JSON.parse(statusText);
    assert.equal(parsed.total_providers, 24);
    assert.equal(parsed.providers.length, 24);

    const route = await client.request("tools/call", {
      name: "brain_route",
      arguments: { task: "research the best graffiti supply drop this week" },
    });
    const routed = JSON.parse(route.result.content[0].text);
    assert.equal(routed.provider, "perplexity");

    const pause = await client.request("tools/call", { name: "app_pause_all", arguments: { confirm: false } });
    const refused = JSON.parse(pause.result.content[0].text);
    assert.equal(refused.status, "refused");
    assert.match(refused.message, /confirmation required/);

    const tab = await client.request("tools/call", { name: "app_switch_tab", arguments: { tab: "dyno" } });
    const switched = JSON.parse(tab.result.content[0].text);
    assert.equal(switched.status, "ok");
    assert.equal(switched.url, "https://gxrey59-dev.github.io/Bolt.new/#deck-dyno");

    const bad = await client.request("tools/call", { name: "tools/call", arguments: {} });
    assert.equal(bad.result.isError, true);
  } finally {
    client.close();
  }
});

test("stdio: brain_think with no keys files a council plan and returns 24 unlinked seats", async () => {
  const dir = mkdtempSync(join(tmpdir(), "neural-savant-stdio-"));
  const inbox = join(dir, "inbox.jsonl");
  const memory = join(dir, "memory.jsonl");
  const scrubbed = { ...process.env };
  for (const key of Object.keys(scrubbed)) {
    if (/_API_KEY$/.test(key) || key === "ANYTHINGLLM_WORKSPACE_SLUG") delete scrubbed[key];
  }
  scrubbed.BRAIN_INBOX_PATH = inbox;
  scrubbed.BRAIN_MEMORY_PATH = memory;
  const client = new RpcClient(scrubbed);
  try {
    await client.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    const think = await client.request("tools/call", {
      name: "brain_think",
      arguments: { task: "research the best graffiti supply drop this week" },
    });
    const result = JSON.parse(think.result.content[0].text);
    assert.equal(result.status, "ok");
    assert.equal(result.seats.length, 24);
    assert.equal(result.lead, "perplexity");
    assert.equal(result.linked_count, 0);
    assert.equal(result.unlinked_count, 24);
    assert.match(result.synthesis_prompt, /not yet filed/);
    assert.ok(result.synthesis_prompt.includes(result.council_id));
    // The plan message was filed in the temp inbox, not the real one.
    const lines = readFileSync(inbox, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const plan = lines.find((m) => m.subject === result.council_id);
    assert.ok(plan, "brain_think must file the council plan in the inbox");
    assert.equal(JSON.parse(plan.body).type, "council_plan");
    // brain://memory is empty when no feedback has been recorded.
    const mem = await client.request("resources/read", { uri: "brain://memory" });
    assert.equal(mem.result.contents[0].text, "");
  } finally {
    client.close();
  }
});
