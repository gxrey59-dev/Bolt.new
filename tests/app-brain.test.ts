import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * brainProviders.ts imports ./deckSections, which imports './screens'
 * (extensionless) and '@/lib/types' — neither resolves under node
 * --experimental-strip-types, the runner scripts/run-tests.mjs uses. So this
 * test does two things instead of importing the module:
 *  1. It parses the GENERATED registry (brainRegistry.generated.ts) and checks
 *     the registry itself: exactly the 24 AI apps, in order.
 *  2. It extracts the pure routing/council block out of brainProviders.ts
 *     (marked __BRAIN_PURE_START__), writes it to a temp module that imports
 *     only the generated registry, and imports that — so routeBrain,
 *     kindOfTask, planCouncil and netTrustFromSnapshot run for real, against
 *     the parsed registry data.
 * The panel and Master wiring are still checked as source, as before.
 */
const providersSource = readFileSync(
  new URL("../src/features/master/brainProviders.ts", import.meta.url),
  "utf8",
);
const registrySource = readFileSync(
  new URL("../src/features/master/brainRegistry.generated.ts", import.meta.url),
  "utf8",
);
const panelSource = readFileSync(
  new URL("../src/features/master/BrainPanel.tsx", import.meta.url),
  "utf8",
);
const masterSource = readFileSync(
  new URL("../src/features/master/Master.tsx", import.meta.url),
  "utf8",
);

const expectedIds = [
  "deepseek", "claude", "chatgpt", "gemini", "gemini_enterprise", "ai_studio",
  "grok", "grok_bot", "perplexity", "manus", "copilot", "microsoft_designer",
  "anythingllm", "termux", "runable",
  "sol_max", "neon_1", "neon_2", "neon_3", "neon_4",
  "lovable", "v0", "bolt_new", "replit",
];

/* String-aware balanced-literal extraction: strings in the registry hold
   apostrophes and slashes, so a naive scanner would miscount brackets. */
function extractBalanced(source: string, start: string, open: string, close: string): string {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `${start} must be present`);
  const begin = source.indexOf(open, at);
  let depth = 0;
  let inString: string | null = null;
  for (let i = begin; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return source.slice(begin, i + 1);
    }
  }
  throw new Error(`Unbalanced literal after ${start}`);
}
function evalLiteral<T>(code: string): T {
  return new Function(`return (${code});`)() as T;
}

const registry = evalLiteral<Record<string, unknown>[]>(
  extractBalanced(registrySource, "export const BRAIN_REGISTRY", "[", "]"),
);
const providerKeywords = evalLiteral<Record<string, string[]>>(
  extractBalanced(registrySource, "export const PROVIDER_KEYWORDS", "{", "}"),
);
const categoryKeywords = evalLiteral<Record<string, string[]>>(
  extractBalanced(registrySource, "export const CATEGORY_KEYWORDS", "{", "}"),
);
const providerKind = evalLiteral<Record<string, string>>(
  extractBalanced(registrySource, "export const PROVIDER_KIND", "{", "}"),
);
const councilRoles = evalLiteral<Record<string, string>>(
  extractBalanced(registrySource, "export const COUNCIL_ROLES", "{", "}"),
);
const jobKinds = evalLiteral<string[]>(
  extractBalanced(registrySource, "export const JOB_KINDS", "[", "]"),
);

/* Import the pure block standalone. */
const pureMarker = "/* __BRAIN_PURE_START__";
const pureAt = providersSource.indexOf(pureMarker);
assert.ok(pureAt >= 0, "brainProviders.ts must mark the pure block with __BRAIN_PURE_START__");
const pureBlock = providersSource.slice(pureAt).replace(/^export /gm, "");
const registryPath = fileURLToPath(
  new URL("../src/features/master/brainRegistry.generated.ts", import.meta.url),
);
const tmpDir = mkdtempSync(join(tmpdir(), "app-brain-"));
const tmpFile = join(tmpDir, "brain-pure.mts");
writeFileSync(
  tmpFile,
  [
    `import { BRAIN_REGISTRY, PROVIDER_KEYWORDS, CATEGORY_KEYWORDS, PROVIDER_KIND, COUNCIL_ROLES, JOB_KINDS } from ${JSON.stringify(registryPath)};`,
    pureBlock,
    "export { BRAIN_PROVIDERS, routeBrain, kindOfTask, planCouncil, netTrustFromSnapshot };",
  ].join("\n"),
);
const brain = await import(pathToFileURL(tmpFile).href) as {
  BRAIN_PROVIDERS: { id: string; name: string; purpose: string; website: string | null; status: string }[];
  routeBrain: (task: string, trust?: Record<string, Record<string, number>>) => {
    provider: { id: string; name: string; purpose: string };
    runnerUp: { id: string; name: string; purpose: string };
    third: { id: string; name: string; purpose: string };
    kind: string;
    reasons: string[];
  };
  kindOfTask: (task: string) => string;
  planCouncil: (task: string, trust?: Record<string, Record<string, number>>) => {
    councilId: string;
    task: string;
    kind: string;
    lead: { id: string; name: string; purpose: string };
    second: { id: string; name: string; purpose: string };
    third: { id: string; name: string; purpose: string };
    seats: {
      seat: number;
      provider: { id: string; name: string; purpose: string };
      role: string;
      job: string;
      prompt: string;
      website: string | null;
    }[];
    synthesisPrompt: string;
    openQuestions: string[];
  };
  netTrustFromSnapshot: (snapshot: {
    trust: Record<string, Record<string, { good: number; bad: number }>>;
    lessons: string[];
    updatedAt: string | null;
  }) => Record<string, Record<string, number>>;
};
rmSync(tmpDir, { recursive: true, force: true });

test("generated registry has exactly the 24 AI apps, each with a purpose, link method and website", () => {
  assert.equal(registry.length, 24);
  assert.deepEqual(registry.map((p) => p.id as string), expectedIds);
  assert.equal(new Set(registry.map((p) => p.id)).size, 24);
  for (const provider of registry) {
    assert.ok(typeof provider.name === "string" && provider.name.length > 0, `${provider.id} needs a name`);
    assert.ok(typeof provider.purpose === "string" && provider.purpose.length > 10, `${provider.id} needs a purpose`);
    assert.ok(typeof provider.linkMethod === "string" && provider.linkMethod.length > 0, `${provider.id} needs a linkMethod`);
    assert.ok(provider.website === null || typeof provider.website === "string", `${provider.id} website must be a string or null`);
    assert.ok(Array.isArray(provider.bestFor) && provider.bestFor.length > 0, `${provider.id} needs bestFor`);
  }
  /* Runable has no web app to open — the panel must say "open the app", never invent a link. */
  assert.equal(registry.find((p) => p.id === "runable")?.website, null);
  assert.equal(providerKeywords.runable.length > 0, true);
});

test("Grok, Sol Max, and Neon 1–4 are council seats with real jobs (Dec 6, 2026)", () => {
  /* Grok was already seat 7 (realtime / live check, XAI_API_KEY) — this pins
     it so nobody drops it. Sol Max and Neon 1–4 were added Dec 6 on Popeye's
     word; Sol Max's identity and the "4 Neon" reading are provisional — see
     docs/COUNCIL-SEATS-DEC6.md. All five are manual paste-and-copy seats. */
  const grok = registry.find((p) => p.id === "grok");
  assert.equal(grok?.name, "Grok");
  assert.equal(grok?.linkMethod, "XAI_API_KEY");
  assert.equal(providerKind.grok, "realtime");
  assert.equal(councilRoles.grok, "Live check — anything happening right now that changes the answer.");
  assert.equal(registry.find((p) => p.id === "grok_bot")?.linkMethod, "XAI_API_KEY");
  assert.equal(registry.find((p) => p.id === "gemini")?.name, "Gemini");
  for (const id of ["sol_max", "neon_1", "neon_2", "neon_3", "neon_4"]) {
    const seat = registry.find((p) => p.id === id);
    assert.ok(seat, `${id} must be a council seat`);
    assert.equal(seat?.linkMethod, "MANUAL_PASTE", `${id} must be manual paste-and-copy, no key`);
    assert.ok((providerKeywords[id] ?? []).length > 0, `${id} needs router keywords`);
    assert.ok(typeof councilRoles[id] === "string" && councilRoles[id].length > 0, `${id} needs a council role`);
  }
  assert.equal(registry.find((p) => p.id === "sol_max")?.website, null);
  /* Routing still works for the new seats. */
  assert.equal(brain.routeBrain("check this wallet on-chain on solana").provider.id, "sol_max");
  assert.equal(brain.routeBrain("design the neon schema for the ledger").provider.id, "neon_1");
  assert.equal(brain.routeBrain("what is happening on X right now, breaking news").provider.id, "grok");
  const plan = brain.planCouncil("research the best graffiti supply drop this week");
  for (const id of ["grok", "sol_max", "neon_1", "neon_2", "neon_3", "neon_4"]) {
    assert.ok(plan.seats.some((s) => s.provider.id === id), `${id} must be seated in every council`);
  }
});

test("AI app builders are council seats with real jobs (Dec 6, 2026)", () => {
  /* Lovable, v0, Bolt.new, Replit — added Dec 6 on Popeye's word, with the
     free-tier / paid facts he stated. All four are manual paste-and-copy
     seats (MANUAL_PASTE): no paid plans, no sign-ups, no API keys, no spend.
     Bolt.new is this app's home — it gets the fast-prototype seat. */
  for (const id of ["lovable", "v0", "bolt_new", "replit"]) {
    const seat = registry.find((p) => p.id === id);
    assert.ok(seat, `${id} must be a council seat`);
    assert.equal(seat?.linkMethod, "MANUAL_PASTE", `${id} must be manual paste-and-copy, no key`);
    assert.ok((providerKeywords[id] ?? []).length > 0, `${id} needs router keywords`);
    assert.ok(typeof councilRoles[id] === "string" && councilRoles[id].length > 0, `${id} needs a council role`);
  }
  assert.equal(registry.find((p) => p.id === "bolt_new")?.website, "https://bolt.new/");
  assert.equal(brain.routeBrain("build an mvp in lovable").provider.id, "lovable");
  assert.equal(brain.routeBrain("polish the frontend with v0").provider.id, "v0");
  assert.equal(brain.routeBrain("build a fast prototype in bolt.new").provider.id, "bolt_new");
  assert.equal(brain.routeBrain("build this in the replit cloud ide").provider.id, "replit");
  const plan = brain.planCouncil("research the best graffiti supply drop this week");
  for (const id of ["lovable", "v0", "bolt_new", "replit"]) {
    assert.ok(plan.seats.some((s) => s.provider.id === id), `${id} must be seated in every council`);
  }
});

test("brainProviders builds its list from the generated registry, all unlinked, no old tables", () => {
  assert.deepEqual(brain.BRAIN_PROVIDERS.map((p) => p.id), expectedIds);
  assert.equal(brain.BRAIN_PROVIDERS.every((p) => p.status === "unlinked"), true);
  /* Every provider starts unlinked — the panel must never show a fake connection. */
  assert.equal((providersSource.match(/status: "unlinked"/g) ?? []).length, 1);
  assert.equal(providersSource.includes('status: "linked"'), false);
  assert.match(providersSource, /BRAIN_PROVIDERS[^=]*= BRAIN_REGISTRY\.map/);
  assert.match(providersSource, /import \{[^}]*BRAIN_REGISTRY[^}]*\} from "\.\/brainRegistry\.generated";/);
  /* The old hand-kept category tables are gone — the generated data rules now. */
  assert.equal(providersSource.includes("CATEGORY_PROVIDER"), false);
  assert.equal(providersSource.includes("CATEGORY_ORDER"), false);
});

test("routeBrain picks perplexity for research, deepseek for reasoning, designer for design, AnythingLLM for private docs", () => {
  assert.equal(
    brain.routeBrain("research the best graffiti supply drop this week and cite your sources").provider.id,
    "perplexity",
  );
  assert.equal(
    brain.routeBrain("solve this math problem and prove each step of the reasoning step by step").provider.id,
    "deepseek",
  );
  assert.equal(
    brain.routeBrain("design a poster for the RISE drop with new artwork").provider.id,
    "microsoft_designer",
  );
  assert.equal(
    brain.routeBrain("search my private lyrics and notes for the line about tomorrow").provider.id,
    "anythingllm",
  );
});

test("routeBrain falls back to ChatGPT / Claude / Perplexity when nothing matches", () => {
  const route = brain.routeBrain("zxqv wobble");
  assert.equal(route.provider.id, "chatgpt");
  assert.equal(route.runnerUp.id, "claude");
  assert.equal(route.third.id, "perplexity");
  assert.equal(route.kind, "general");
  assert.match(route.reasons[0], /generalist/);
});

test("kindOfTask classifies by CATEGORY_KEYWORDS, fallback general", () => {
  assert.equal(brain.kindOfTask("research the best drop and cite your sources"), "research");
  assert.equal(brain.kindOfTask("write lyrics for a song about tomorrow"), "writing");
  assert.equal(brain.kindOfTask("zxqv wobble"), "general");
  /* The parsed tables the mirror would use are the real ones. */
  assert.deepEqual(Object.keys(categoryKeywords).sort(), [...jobKinds].sort());
  assert.equal(providerKind.perplexity, "research");
  assert.equal(providerKind.deepseek, "reasoning");
});

test("trust boost raises a provider's rank for the same-kind task and lowers it on bad feedback", () => {
  /* "compare options" (deepseek, 2) ties "research" + "best" (perplexity, 2);
     registry order breaks the tie for deepseek. */
  const task = "compare options for the best research";
  assert.equal(brain.routeBrain(task).provider.id, "deepseek");
  assert.equal(brain.kindOfTask(task), "research");
  assert.equal(
    brain.routeBrain(task, { perplexity: { research: 2 } }).provider.id,
    "perplexity",
  );
  /* Trust for another kind does not count: perplexity's research trust must
     not lift it on a reasoning task. */
  assert.equal(
    brain.routeBrain("solve this math problem and prove the logic step by step", { perplexity: { research: 3 } }).provider.id,
    "deepseek",
  );
  /* Bad feedback lowers: deepseek leads the reasoning task untrusted, but
     three bad marks drop it below claude. */
  const reasoning = "prove the logic step by step and write the essay in depth";
  assert.equal(brain.kindOfTask(reasoning), "reasoning");
  assert.equal(brain.routeBrain(reasoning).provider.id, "deepseek");
  assert.equal(
    brain.routeBrain(reasoning, { deepseek: { reasoning: -3 } }).provider.id,
    "claude",
  );
});

test("netTrustFromSnapshot turns { good, bad } counts into net trust", () => {
  assert.deepEqual(
    brain.netTrustFromSnapshot({
      trust: {
        perplexity: { research: { good: 3, bad: 1 } },
        deepseek: { reasoning: { good: 0, bad: 2 } },
      },
      lessons: [],
      updatedAt: null,
    }),
    { perplexity: { research: 2 }, deepseek: { reasoning: -2 } },
  );
});

test("planCouncil seats all 24 minds exactly once, lead/second/third first, rest in registry order", () => {
  const plan = brain.planCouncil("research the best graffiti supply drop this week");
  assert.equal(plan.seats.length, 24);
  assert.deepEqual(
    plan.seats.map((s) => s.seat),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
  );
  assert.equal(new Set(plan.seats.map((s) => s.provider.id)).size, 24);
  assert.deepEqual(
    plan.seats.map((s) => s.provider.id).sort(),
    [...expectedIds].sort(),
  );
  /* Top 3 match the router, and sit in seats 1-3. */
  const route = brain.routeBrain("research the best graffiti supply drop this week");
  assert.equal(plan.lead.id, route.provider.id);
  assert.equal(plan.second.id, route.runnerUp.id);
  assert.equal(plan.third.id, route.third.id);
  assert.notEqual(plan.lead.id, plan.second.id);
  assert.notEqual(plan.lead.id, plan.third.id);
  assert.notEqual(plan.second.id, plan.third.id);
  assert.equal(plan.seats[0].provider.id, plan.lead.id);
  assert.equal(plan.seats[1].provider.id, plan.second.id);
  assert.equal(plan.seats[2].provider.id, plan.third.id);
  assert.equal(plan.seats[0].role, "Lead");
  assert.equal(plan.seats[1].role, "Second");
  assert.equal(plan.seats[2].role, "Third");
  /* The other 12 keep registry order and their council roles verbatim. */
  const rest = expectedIds.filter((id) => ![plan.lead.id, plan.second.id, plan.third.id].includes(id));
  assert.deepEqual(plan.seats.slice(3).map((s) => s.provider.id), rest);
  for (const seat of plan.seats.slice(3)) {
    assert.equal(seat.role, councilRoles[seat.provider.id]);
    assert.equal(seat.job, councilRoles[seat.provider.id]);
  }
  /* Lead/second/third jobs are their purposes. */
  assert.equal(plan.seats[0].job, plan.lead.purpose);
  assert.equal(plan.seats[1].job, plan.second.purpose);
  assert.equal(plan.seats[2].job, plan.third.purpose);
});

test("planCouncil prompts: lead gets the task verbatim, every seat has a prompt and a website-or-app-note", () => {
  const task = "research the best graffiti supply drop this week";
  const plan = brain.planCouncil(task);
  assert.equal(plan.seats[0].prompt, task);
  for (const seat of plan.seats) {
    assert.ok(seat.prompt.length > 0, `${seat.provider.id} needs a prompt`);
    assert.ok(seat.website === null || typeof seat.website === "string", `${seat.provider.id} needs a website or null`);
  }
  assert.match(plan.seats[1].prompt, /^Council task: "research the best graffiti supply drop this week"\. You are Second — /);
  assert.match(plan.seats[1].prompt, /Give only your part, briefly, so the lead can synthesize it into one answer\.$/);
  assert.match(plan.seats[2].prompt, /You are Third — /);
  for (const seat of plan.seats.slice(3)) {
    assert.match(seat.prompt, new RegExp(`^Council task: "${task.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\. Your seat: `));
  }
  /* Runable's seat carries null, so the panel must render "open the app". */
  assert.equal(plan.seats.find((s) => s.provider.id === "runable")?.website, null);
});

test("planCouncil synthesis prompt names the lead and the council id; ids are unique", () => {
  const plan = brain.planCouncil("design a poster for the RISE drop");
  assert.match(plan.councilId, /^council-[0-9a-z]+-[0-9a-z]{6}$/);
  assert.ok(plan.synthesisPrompt.includes(plan.lead.name), "synthesis prompt must name the lead");
  assert.ok(plan.synthesisPrompt.includes(plan.councilId), "synthesis prompt must name the council");
  assert.ok(plan.synthesisPrompt.includes("brain_send"), "synthesis prompt must say how answers come back");
  assert.ok(plan.synthesisPrompt.includes("never invent"), "synthesis prompt must forbid inventing");
  for (const seat of plan.seats) {
    assert.ok(plan.synthesisPrompt.includes(seat.provider.name), `synthesis prompt must list ${seat.provider.name}`);
  }
  const again = brain.planCouncil("design a poster for the RISE drop");
  assert.notEqual(again.councilId, plan.councilId);
});

test("planCouncil asks the live-vs-paper question on trading tasks, and only then", () => {
  const trading = brain.planCouncil("should I buy this live position or paper trade it");
  assert.equal(trading.openQuestions.length, 1);
  assert.match(trading.openQuestions[0], /^Live or paper\?/);
  assert.match(trading.openQuestions[0], /never assume/);
  assert.deepEqual(brain.planCouncil("design a poster for the RISE drop").openQuestions, []);
});

test("BRAIN_TABS is the deck list, imported — not a second hardcoded list", () => {
  assert.match(
    providersSource,
    /import \{ deckSections, type DeckSection \} from "\.\/deckSections";/,
  );
  assert.match(
    providersSource,
    /export const BRAIN_TABS: readonly DeckSection\[\] = deckSections;/,
  );
});

test("panel is the Neural Savant: heading, council section with input + answer area, learned strip, all 24 seats", () => {
  assert.match(panelSource, /NEURAL SAVANT/);
  assert.match(panelSource, /One badass brain · twenty-four minds/);
  assert.match(panelSource, /Ask the brain/);
  assert.match(panelSource, /planCouncil\(task\.trim\(\), trust\)/);
  assert.match(panelSource, /routeBrain\(task, trust\)/);
  assert.match(panelSource, /council\.synthesisPrompt/);
  assert.match(panelSource, /council\.councilId/);
  assert.match(panelSource, /brain_send/);
  assert.match(panelSource, /mcp-server\/brain-inbox\.jsonl/);
  assert.match(panelSource, /council\.seats\.map/);
  assert.match(panelSource, /Needs paste/);
  assert.match(panelSource, /navigator\.clipboard/);
  assert.match(panelSource, /Open the app/);
  assert.match(panelSource, /What the brain learned/);
  assert.match(panelSource, /BRAIN_MEMORY_SNAPSHOT/);
  assert.match(panelSource, /Nothing learned yet — run a council, then file feedback with brain_feedback and the brain gets sharper\./);
  assert.match(panelSource, /BRAIN_PROVIDERS/);
  assert.match(panelSource, /BRAIN_TABS/);
  for (const id of expectedIds) {
    assert.ok(panelSource.includes(id), `BrainPanel must mention ${id}`);
  }
});

test("panel's PAUSE ALL goes through the cockpit's confirm flow — no pause path of its own", () => {
  // The stop button arrives as a prop and is rendered as-is.
  assert.match(panelSource, /stop: ReactNode/);
  assert.match(panelSource, /<div className="ab-stop">\{stop\}<\/div>/);
  // No direct control call, no RPC, no PAUSE ALL button built in the panel.
  assert.equal(panelSource.includes("control("), false);
  assert.equal(panelSource.includes("rise_console_control"), false);
  // Master passes the cockpit's own confirm-gated all-stop action in.
  assert.match(
    masterSource,
    /<BrainPanel\s+onClose=\{closeBrain\}\s+stop=\{button\("all-stop",/,
  );
});

test("Master wires the brain in: #brain hash, palette entry, header and floating buttons", () => {
  assert.match(masterSource, /location\.hash === "#brain"/);
  assert.match(masterSource, /const \[brainOpen, setBrainOpen\]/);
  assert.match(masterSource, /add\("brain", "Open App Brain"/);
  assert.match(masterSource, /import BrainPanel from "\.\/BrainPanel";/);
  assert.match(masterSource, /<BrainPanel/);
  assert.match(masterSource, /className="mc-brain-btn" aria-label="Open App Brain"/);
  assert.match(masterSource, /<Brain size=\{16\} \/><span className="mc-tool-label">App Brain<\/span>/);
  // Opening the brain closes the console and Empire OS, like they do each other.
  assert.match(
    masterSource,
    /setConsoleOpen\(false\); setEmpireOpen\(false\); setBrainOpen\(true\);/,
  );
});
