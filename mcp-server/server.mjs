// RISE Pit Lane app-brain MCP server — JSON-RPC 2.0 over stdio.
// Protocol version 2024-11-05. Node builtins only. Run: node server.mjs
// No keys are stored in files; providers and the app read them from env.
import { createInterface } from "node:readline";
import { PROVIDERS } from "./providers.mjs";
import {
  askProvider,
  brainStatus,
  brainThink,
  broadcastMessage,
  councilStatus,
  listInbox,
  planCouncil,
  readMemory,
  recordFeedback,
  routeTask,
  sendMessage,
} from "./brain.mjs";
import {
  appLinks,
  appOpenConsole,
  appOpenEmpire,
  appPauseAll,
  appResumeAll,
  appSnapshot,
  appSwitchTab,
  loadDeckSections,
} from "./app.mjs";

const SERVER_INFO = { name: "neural-savant", version: "0.1.0" };
const PROTOCOL_VERSION = "2024-11-05";

// --- Tool definitions -------------------------------------------------------

const providerTools = PROVIDERS.map((p) => ({
  name: `ask_${p.id}`,
  description: `${p.name}: ${p.purpose} Ask it a question. Returns a live answer only if ${p.name} is linked; otherwise returns unlinked with the exact step to link it.`,
  inputSchema: {
    type: "object",
    properties: { prompt: { type: "string", description: "The question or task for this provider." } },
    required: ["prompt"],
  },
}));

const TOOLS = [
  ...providerTools,
  {
    name: "brain_route",
    description: "Pick the best of the 15 brain providers for a task, with reasons and a runner-up. No API call is made.",
    inputSchema: { type: "object", properties: { task: { type: "string" } }, required: ["task"] },
  },
  {
    name: "brain_ask",
    description: "Ask any one brain provider by id. Calls its real API when linked; otherwise returns unlinked with the env var and a ready-to-paste prompt.",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", description: `One of: ${PROVIDERS.map((p) => p.id).join(", ")}` },
        prompt: { type: "string" },
      },
      required: ["provider", "prompt"],
    },
  },
  {
    name: "brain_think",
    description: "Run a 15-seat neural savant council on a task: every mind is asked in seat order (live answer when linked, ready-to-paste prompt when not), the plan is filed in the inbox, and a synthesis prompt for the lead comes back. Never invents an answer.",
    inputSchema: { type: "object", properties: { task: { type: "string" } }, required: ["task"] },
  },
  {
    name: "brain_council",
    description: "Plan a 15-seat council for a task without calling any provider: lead/second/third by score, the other 12 seats by their council roles, each with its prompt and where to file its answer. minds (optional) picks the lead.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string" },
        minds: { type: "array", items: { type: "string" }, description: "Optional provider ids; the first valid one leads." },
      },
      required: ["task"],
    },
  },
  {
    name: "brain_council_status",
    description: "Where a council stands: which seats have filed answers in the inbox, who is next, the synthesis prompt, and the assembled answer so far.",
    inputSchema: { type: "object", properties: { council_id: { type: "string" } }, required: ["council_id"] },
  },
  {
    name: "brain_feedback",
    description: "Record whether a provider's council answer was good or bad for a task. It moves that provider's trust (and its rank) for the same kind of task next time.",
    inputSchema: {
      type: "object",
      properties: {
        council_id: { type: "string" },
        provider: { type: "string", description: `One of: ${PROVIDERS.map((p) => p.id).join(", ")}` },
        task: { type: "string" },
        outcome: { type: "string", description: "good or bad" },
        note: { type: "string" },
      },
      required: ["council_id", "provider", "task", "outcome"],
    },
  },
  {
    name: "brain_memory",
    description: "Read what the brain has learned from feedback: trust per provider per kind, recent councils, and lessons. Filter by provider when given.",
    inputSchema: {
      type: "object",
      properties: { provider: { type: "string", description: "Optional provider id to filter by." } },
    },
  },
  {
    name: "brain_send",
    description: "Send a message from one brain member to another (provider, app, brain, or user). Stored append-only in brain-inbox.jsonl.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string" },
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["from", "to", "subject", "body"],
    },
  },
  {
    name: "brain_broadcast",
    description: "Broadcast a message from one brain member to every provider and the app.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["from", "subject", "body"],
    },
  },
  {
    name: "brain_inbox",
    description: "List messages addressed to a provider (or 'all' for everything).",
    inputSchema: {
      type: "object",
      properties: { for: { type: "string", description: "Provider id, app, brain, user, or all." } },
      required: ["for"],
    },
  },
  {
    name: "brain_status",
    description: "Link status of all 15 providers and of the Pit Lane app. Linked means its env credential is present; it never shows the credential itself.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "app_snapshot",
    description: "Read the live Pit Lane console snapshot from Supabase (rise_console_snapshot). Unlinked without SUPABASE_ANON_KEY and PITLANE_OPERATOR_JWT — no fake data.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "app_pause_all",
    description: "PAUSE ALL lanes in Pit Lane. REQUIRES confirm: true or it is refused and nothing happens. This is the emergency stop — it is never fired silently.",
    inputSchema: {
      type: "object",
      properties: { confirm: { type: "boolean", description: "Must be true. Without it the call is refused and no request is made." } },
      required: ["confirm"],
    },
  },
  {
    name: "app_resume_all",
    description: "Resume all lanes in Pit Lane. REQUIRES confirm: true or it is refused and nothing happens.",
    inputSchema: {
      type: "object",
      properties: { confirm: { type: "boolean", description: "Must be true. Without it the call is refused and no request is made." } },
      required: ["confirm"],
    },
  },
  {
    name: "app_switch_tab",
    description: "Return the deep link for one of the 17 Pit Lane tabs. Validates the tab against the app's own deckSections list. The server has no browser and does not click.",
    inputSchema: {
      type: "object",
      properties: { tab: { type: "string", description: "One of the 17 deck tabs, e.g. dyno." } },
      required: ["tab"],
    },
  },
  {
    name: "app_open_console",
    description: "Return the #console deep link for the Pit Lane handheld controller.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "app_open_empire",
    description: "Return the #empire deep link for the Empire OS view.",
    inputSchema: { type: "object", properties: {} },
  },
];

const HANDLERS = {
  brain_route: (a) => routeTask(a.task),
  brain_ask: (a) => askProvider(a.provider, a.prompt),
  brain_think: (a) => brainThink(a.task, { env: process.env }),
  brain_council: (a) => planCouncil(a.task, { minds: a.minds, env: process.env }),
  brain_council_status: (a) => councilStatus(a.council_id, { env: process.env }),
  brain_feedback: (a) => recordFeedback(a, { env: process.env }),
  brain_memory: (a) => readMemory(a, { env: process.env }),
  brain_send: (a) => sendMessage(a),
  brain_broadcast: (a) => broadcastMessage(a),
  brain_inbox: (a) => listInbox(a),
  brain_status: () => brainStatus(),
  app_snapshot: () => appSnapshot(),
  app_pause_all: (a) => appPauseAll(a),
  app_resume_all: (a) => appResumeAll(a),
  app_switch_tab: (a) => appSwitchTab(a.tab),
  app_open_console: () => appOpenConsole(),
  app_open_empire: () => appOpenEmpire(),
};
for (const p of PROVIDERS) {
  HANDLERS[`ask_${p.id}`] = (a) => askProvider(p.id, a.prompt);
}

const RESOURCES = [
  { uri: "brain://providers", name: "Provider registry", description: "All 15 brain providers, their purpose, and how to link each.", mimeType: "application/json" },
  { uri: "brain://inbox", name: "Brain inbox", description: "Append-only message log between providers and the app.", mimeType: "application/jsonl" },
  { uri: "brain://status", name: "Brain link status", description: "Which providers and the app are linked right now.", mimeType: "application/json" },
  { uri: "brain://memory", name: "Brain memory", description: "Feedback the brain has learned from: trust per provider per kind, recent councils, lessons. Empty when no feedback has been recorded.", mimeType: "application/jsonl" },
  { uri: "app://links", name: "Pit Lane deep links", description: "Console, Empire OS, and all 17 tab deep links.", mimeType: "application/json" },
];

// --- JSON-RPC plumbing ------------------------------------------------------

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function result(id, resultValue) {
  send({ jsonrpc: "2.0", id, result: resultValue });
}

function error(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleCall(name, args) {
  const handler = HANDLERS[name];
  if (!handler) throw Object.assign(new Error(`Unknown tool "${name}".`), { code: -32602 });
  return handler(args ?? {});
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    if (msg && typeof msg === "object" && "id" in msg) error(msg.id, -32600, "Invalid Request");
    return;
  }
  const isNotification = msg.id === undefined;
  try {
    switch (msg.method) {
      case "initialize":
        if (!isNotification) {
          result(msg.id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
            serverInfo: SERVER_INFO,
          });
        }
        break;
      case "notifications/initialized":
      case "notifications/cancelled":
        break; // notifications: no reply
      case "ping":
        if (!isNotification) result(msg.id, {});
        break;
      case "tools/list":
        if (!isNotification) result(msg.id, { tools: TOOLS });
        break;
      case "tools/call": {
        if (isNotification) break;
        const name = msg.params?.name;
        const args = msg.params?.arguments ?? {};
        try {
          const value = await handleCall(name, args);
          result(msg.id, { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
        } catch (err) {
          result(msg.id, {
            content: [{ type: "text", text: JSON.stringify({ status: "error", message: String(err?.message ?? err) }, null, 2) }],
            isError: true,
          });
        }
        break;
      }
      case "resources/list":
        if (!isNotification) result(msg.id, { resources: RESOURCES });
        break;
      case "resources/read": {
        if (isNotification) break;
        const uri = msg.params?.uri;
        try {
          const text = await readResource(uri);
          result(msg.id, { contents: [{ uri, mimeType: mimeFor(uri), text }] });
        } catch (err) {
          error(msg.id, -32602, String(err?.message ?? err));
        }
        break;
      }
      default:
        if (!isNotification) error(msg.id, -32601, `Method not found: ${msg.method}`);
    }
  } catch (err) {
    if (!isNotification) error(msg.id, -32603, String(err?.message ?? err));
  }
}

function mimeFor(uri) {
  return (RESOURCES.find((r) => r.uri === uri)?.mimeType) ?? "application/json";
}

async function readResource(uri) {
  const { readFileSync, existsSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const here = dirname(fileURLToPath(import.meta.url));
  switch (uri) {
    case "brain://providers":
      return JSON.stringify(PROVIDERS, null, 2);
    case "brain://inbox": {
      const path = process.env.BRAIN_INBOX_PATH ?? join(here, "brain-inbox.jsonl");
      return existsSync(path) ? readFileSync(path, "utf8") : "";
    }
    case "brain://status":
      return JSON.stringify(brainStatus(), null, 2);
    case "brain://memory": {
      const path = process.env.BRAIN_MEMORY_PATH ?? join(here, "brain-memory.jsonl");
      return existsSync(path) ? readFileSync(path, "utf8") : "";
    }
    case "app://links":
      return JSON.stringify({ ...appLinks(), tabs: loadDeckSections() }, null, 2);
    default:
      throw new Error(`Unknown resource "${uri}".`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  void handleMessage(msg);
});
