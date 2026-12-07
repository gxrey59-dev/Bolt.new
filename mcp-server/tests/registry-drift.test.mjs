import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORY_KEYWORDS,
  COUNCIL_ROLES,
  JOB_KINDS,
  PROVIDER_KIND,
  PROVIDERS,
} from "../providers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GENERATED = join(HERE, "..", "..", "src", "features", "master", "brainRegistry.generated.ts");
const REGEN = "run node mcp-server/sync-providers.mjs to regenerate it";

// Mirrors LINK_METHOD_OVERRIDE in mcp-server/sync-providers.mjs: the
// presentation-only link method for providers with no API env var.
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

function linkMethodOf(provider) {
  return provider.api?.env ?? LINK_METHOD_OVERRIDE[provider.id] ?? "APP_LINK";
}

// Extract the JSON value of `export const NAME = <json> ...;` from the
// generated TS file, balancing brackets with string awareness.
function extractJson(text, name) {
  const marker = `export const ${name}`;
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `generated registry is missing export ${name} — ${REGEN}`);
  const eq = text.indexOf("=", start);
  let i = eq + 1;
  while (/\s/.test(text[i])) i += 1;
  const open = text[i];
  const close = open === "[" ? "]" : open === "{" ? "}" : null;
  assert.ok(close, `generated registry export ${name} is not an array or object — ${REGEN}`);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let j = i; j < text.length; j += 1) {
    const ch = text[j];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === open) depth += 1;
    if (ch === close) {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(i, j + 1));
    }
  }
  assert.fail(`generated registry export ${name} has unbalanced brackets — ${REGEN}`);
}

test("registry drift: generated UI registry matches providers.mjs", () => {
  const text = readFileSync(GENERATED, "utf8");
  const registry = extractJson(text, "BRAIN_REGISTRY");
  const providerKeywords = extractJson(text, "PROVIDER_KEYWORDS");
  const categoryKeywords = extractJson(text, "CATEGORY_KEYWORDS");
  const providerKind = extractJson(text, "PROVIDER_KIND");
  const councilRoles = extractJson(text, "COUNCIL_ROLES");
  const jobKinds = extractJson(text, "JOB_KINDS");

  assert.equal(registry.length, 24, `generated registry has ${registry.length} providers, expected 24 — ${REGEN}`);
  assert.deepEqual(
    registry.map((p) => p.id),
    PROVIDERS.map((p) => p.id),
    `provider ids/order in the generated registry do not match providers.mjs — ${REGEN}`,
  );
  for (let i = 0; i < PROVIDERS.length; i += 1) {
    const expected = PROVIDERS[i];
    const actual = registry[i];
    assert.equal(actual.name, expected.name, `name drift for ${expected.id} — ${REGEN}`);
    assert.equal(actual.purpose, expected.purpose, `purpose drift for ${expected.id} — ${REGEN}`);
    assert.equal(actual.website ?? null, expected.website ?? null, `website drift for ${expected.id} — ${REGEN}`);
    assert.equal(actual.linkMethod, linkMethodOf(expected), `linkMethod drift for ${expected.id} — ${REGEN}`);
    assert.deepEqual(actual.bestFor, expected.strengths.slice(0, 4), `bestFor drift for ${expected.id} — ${REGEN}`);
  }
  assert.deepEqual(
    providerKeywords,
    Object.fromEntries(PROVIDERS.map((p) => [p.id, p.keywords])),
    `provider keywords in the generated registry do not match providers.mjs — ${REGEN}`,
  );
  assert.deepEqual(categoryKeywords, CATEGORY_KEYWORDS, `CATEGORY_KEYWORDS drift — ${REGEN}`);
  assert.deepEqual(providerKind, PROVIDER_KIND, `PROVIDER_KIND drift — ${REGEN}`);
  assert.deepEqual(councilRoles, COUNCIL_ROLES, `COUNCIL_ROLES drift — ${REGEN}`);
  assert.deepEqual(jobKinds, JOB_KINDS, `JOB_KINDS drift — ${REGEN}`);
});
