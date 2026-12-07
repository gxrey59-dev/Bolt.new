// Sync the App Brain UI registry from the MCP server's canonical registry.
// GENERATED FILE — do not edit src/features/master/brainRegistry.generated.ts
// by hand. Run: node mcp-server/sync-providers.mjs
// Reads: mcp-server/providers.mjs (registry, keywords, kinds, council roles)
//        mcp-server/brain-memory.jsonl (learning snapshot, if it exists)
// Writes: src/features/master/brainRegistry.generated.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORY_KEYWORDS,
  COUNCIL_ROLES,
  JOB_KINDS,
  PROVIDER_KIND,
  PROVIDERS,
} from "./providers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "src", "features", "master", "brainRegistry.generated.ts");

// UI link method per provider: the env var when one exists, else the
// presentation-only label the panel already used.
const LINK_METHOD_OVERRIDE = {
  gemini_enterprise: "GOOGLE_WORKSPACE_OAUTH",
  grok_bot: "XAI_API_KEY",
  copilot: "GITHUB_TOKEN",
  microsoft_designer: "MICROSOFT_ACCOUNT_LINK",
  termux: "TERMUX_SSH_KEY",
  runable: "RUNABLE_API_KEY",
  sol_max: "MANUAL_PASTE",
  neon_1: "MANUAL_PASTE",
  neon_2: "MANUAL_PASTE",
  neon_3: "MANUAL_PASTE",
  neon_4: "MANUAL_PASTE",
  lovable: "MANUAL_PASTE",
  v0: "MANUAL_PASTE",
  bolt_new: "MANUAL_PASTE",
  replit: "MANUAL_PASTE",
};

function trustFromMemory() {
  const path = join(HERE, "brain-memory.jsonl");
  const trust = {};
  const notes = [];
  if (!existsSync(path)) return { trust, lessons: [], updatedAt: null };
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  let updatedAt = null;
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.ts) updatedAt = e.ts;
    if (e.type !== "feedback" || !e.provider || !e.kind || !e.outcome) continue;
    trust[e.provider] ??= {};
    trust[e.provider][e.kind] ??= { good: 0, bad: 0 };
    if (e.outcome === "good") trust[e.provider][e.kind].good += 1;
    if (e.outcome === "bad") trust[e.provider][e.kind].bad += 1;
    if (e.note) notes.push(e.note);
  }
  const lessons = [];
  for (const [provider, kinds] of Object.entries(trust)) {
    const name = PROVIDERS.find((p) => p.id === provider)?.name ?? provider;
    for (const [kind, { good, bad }] of Object.entries(kinds)) {
      const net = good - bad;
      if (net >= 2) lessons.push(`${name} is trusted for ${kind} (${net} good).`);
      if (net <= -2) lessons.push(`${name} struggled with ${kind} (${net}).`);
    }
  }
  for (const note of notes.slice(-5)) lessons.push(note);
  return { trust, lessons: lessons.slice(-8), updatedAt };
}

const { trust, lessons, updatedAt } = trustFromMemory();

const registry = PROVIDERS.map((p) => ({
  id: p.id,
  name: p.name,
  purpose: p.purpose,
  bestFor: p.strengths.slice(0, 4),
  linkMethod: p.api?.env ?? LINK_METHOD_OVERRIDE[p.id] ?? "APP_LINK",
  website: p.website ?? null,
}));

const out = `// GENERATED — do not edit by hand. Source of truth: mcp-server/providers.mjs
// Regenerate with: node mcp-server/sync-providers.mjs
// This file is the UI's copy of the brain registry. If it disagrees with
// providers.mjs, the drift test in mcp-server/tests/ fails the build.

export const BRAIN_REGISTRY = ${JSON.stringify(registry, null, 2)} as const;

export const PROVIDER_KEYWORDS: Record<string, string[]> = ${JSON.stringify(
  Object.fromEntries(PROVIDERS.map((p) => [p.id, p.keywords])),
  null,
  2,
)};

export const CATEGORY_KEYWORDS: Record<string, string[]> = ${JSON.stringify(CATEGORY_KEYWORDS, null, 2)};

export const PROVIDER_KIND: Record<string, string> = ${JSON.stringify(PROVIDER_KIND, null, 2)};

export const COUNCIL_ROLES: Record<string, string> = ${JSON.stringify(COUNCIL_ROLES, null, 2)};

export const JOB_KINDS = ${JSON.stringify(JOB_KINDS)} as const;

export type BrainMemorySnapshot = {
  trust: Record<string, Record<string, { good: number; bad: number }>>;
  lessons: string[];
  updatedAt: string | null;
};

export const BRAIN_MEMORY_SNAPSHOT: BrainMemorySnapshot = ${JSON.stringify({ trust, lessons, updatedAt }, null, 2)};
`;

writeFileSync(OUT, out, "utf8");
console.log(`wrote ${OUT} (${registry.length} providers, ${lessons.length} lessons)`);
