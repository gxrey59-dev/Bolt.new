// Manual verification driver: spawns server.mjs over stdio and runs the
// checks the task requires. Run: node drive.mjs
// Prints every real response. No keys are read or printed.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "server.mjs");
const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "inherit"] });

let buf = "";
let id = 1;
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx);
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  }
});

function call(method, params) {
  const myId = id++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout on ${method}`)), 15_000);
    pending.set(myId, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: myId, method, params }) + "\n");
  });
}

function show(label, msg) {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(msg.result ?? msg.error, null, 2));
}

const init = await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "drive", version: "0.1.0" } });
show("initialize", init);
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

const tools = await call("tools/list");
console.log(`\n=== tools/list: ${tools.result.tools.length} tools ===`);
console.log(tools.result.tools.map((t) => t.name).join(", "));

const status = await call("tools/call", { name: "brain_status", arguments: {} });
show("brain_status", { result: JSON.parse(status.result.content[0].text) });

const route = await call("tools/call", { name: "brain_route", arguments: { task: "research the best graffiti supply drop this week" } });
show("brain_route: research the best graffiti supply drop this week", { result: JSON.parse(route.result.content[0].text) });

const pause = await call("tools/call", { name: "app_pause_all", arguments: { confirm: false } });
show("app_pause_all WITHOUT confirm (must refuse)", { result: JSON.parse(pause.result.content[0].text) });

const tab = await call("tools/call", { name: "app_switch_tab", arguments: { tab: "dyno" } });
show("app_switch_tab dyno", { result: JSON.parse(tab.result.content[0].text) });

const ask = await call("tools/call", { name: "brain_ask", arguments: { provider: "perplexity", prompt: "research the best graffiti supply drop this week" } });
show("brain_ask perplexity (no key set — must be unlinked, not faked)", { result: JSON.parse(ask.result.content[0].text) });

child.kill("SIGTERM");
console.log("\nDONE");
