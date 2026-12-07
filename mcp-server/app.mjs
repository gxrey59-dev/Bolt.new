// Pit Lane app control over Supabase: live snapshot, pause/resume, deep links.
// Rebuilt from knowledge after the local repo was lost (Dec 6 2026): the
// contract below is what server.mjs and the app-control tests rely on.
// No credentials are ever logged. Without the Supabase env vars the calls
// return `unlinked` — no fake data. Pause/resume NEVER fire without
// confirm: true.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_BASE_URL = "https://gxrey59-dev.github.io/Bolt.new/";
const HERE = dirname(fileURLToPath(import.meta.url));

// The app's own 17 deck tabs — read from src/features/master/deckSections.ts
// at runtime so the server can never disagree with the app about the tabs.
// FALLBACK_SECTIONS is only used when that file cannot be read (e.g. the
// server is run from a copy without the app source next to it).
const FALLBACK_SECTIONS = [
  "command", "fleet", "stream", "dyno", "house", "throttle", "forge", "mint", "sales",
  "wallets", "queue", "verifier", "contracts", "reputation", "alerts", "ledger", "runbook",
];

export function loadDeckSections() {
  try {
    const path = join(HERE, "..", "src", "features", "master", "deckSections.ts");
    if (!existsSync(path)) return [...FALLBACK_SECTIONS];
    const src = readFileSync(path, "utf8");
    const list = src
      .match(/export const deckSections = \[([\s\S]*?)\] as const;/)?.[1]
      .split(",").map((s) => s.trim().replace(/['"]/g, "")).filter(Boolean) ?? [];
    return list.length === 17 ? list : [...FALLBACK_SECTIONS];
  } catch {
    return [...FALLBACK_SECTIONS];
  }
}

const DECK_SECTIONS = loadDeckSections();

function envOf(env) {
  return env ?? process.env;
}

function supabaseConfig(env) {
  const e = envOf(env);
  const url = (e.SUPABASE_URL ?? e.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
  const anonKey = e.SUPABASE_ANON_KEY ?? e.VITE_SUPABASE_ANON_KEY;
  const jwt = e.PITLANE_OPERATOR_JWT;
  if (!url || !anonKey || !jwt) {
    return {
      ok: false,
      missing: [
        ...(!url ? ["SUPABASE_URL"] : []),
        ...(!anonKey ? ["SUPABASE_ANON_KEY"] : []),
        ...(!jwt ? ["PITLANE_OPERATOR_JWT"] : []),
      ],
    };
  }
  return { ok: true, url, anonKey, jwt };
}

function unlinkedApp(missing) {
  return {
    status: "unlinked",
    missing,
    how_to_link: "Set SUPABASE_URL, SUPABASE_ANON_KEY and PITLANE_OPERATOR_JWT in the server environment. The JWT is the operator's Supabase session token — never paste it in chat.",
  };
}

async function callRpc(fnName, { env, fetchFn, body }) {
  const cfg = supabaseConfig(env);
  if (!cfg.ok) return unlinkedApp(cfg.missing);
  const fn = fetchFn ?? globalThis.fetch;
  try {
    const res = await fn(`${cfg.url}/rest/v1/rpc/${fnName}`, {
      method: "POST",
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(30_000),
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok) {
      const detail = data?.message ?? data?.error ?? `HTTP ${res.status}`;
      return { status: "error", http_status: res.status, message: String(detail).slice(0, 500) };
    }
    return { status: "ok", data };
  } catch (err) {
    return { status: "error", message: String(err?.message ?? err).slice(0, 500) };
  }
}

/** Read the live Pit Lane console snapshot (rise_console_snapshot). */
export function appSnapshot(opts = {}) {
  return callRpc("rise_console_snapshot", { env: opts.env, fetchFn: opts.fetchFn, body: {} });
}

function controlAll(action, args, opts = {}) {
  if (!args || args.confirm !== true) {
    return {
      status: "refused",
      message: "confirmation required — no action taken. Pass confirm: true to pause/resume all lanes.",
    };
  }
  return callRpc("rise_console_control", {
    env: opts.env,
    fetchFn: opts.fetchFn,
    body: { lane: "all", action },
  });
}

/** PAUSE ALL lanes. Refused unless args.confirm is true. */
export function appPauseAll(args, opts = {}) {
  return controlAll("pause", args, opts);
}

/** Resume ALL lanes. Refused unless args.confirm is true. */
export function appResumeAll(args, opts = {}) {
  return controlAll("resume", args, opts);
}

export function appSwitchTab(tab) {
  if (!DECK_SECTIONS.includes(tab)) {
    return {
      status: "invalid",
      message: `Unknown tab "${tab}". Valid tabs: ${DECK_SECTIONS.join(", ")}`,
    };
  }
  return { status: "ok", tab, url: `${APP_BASE_URL}#deck-${tab}` };
}

export function appOpenConsole() {
  return { status: "ok", url: `${APP_BASE_URL}#console` };
}

export function appOpenEmpire() {
  return { status: "ok", url: `${APP_BASE_URL}#empire` };
}

export function appLinks() {
  return {
    console: `${APP_BASE_URL}#console`,
    empire: `${APP_BASE_URL}#empire`,
    base: APP_BASE_URL,
  };
}
