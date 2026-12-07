import { deckSections, type DeckSection } from "./deckSections";
import {
  BRAIN_REGISTRY,
  CATEGORY_KEYWORDS,
  COUNCIL_ROLES,
  JOB_KINDS,
  PROVIDER_KEYWORDS,
  PROVIDER_KIND,
  type BrainMemorySnapshot,
} from "./brainRegistry.generated";

/* Neural Savant — one brain, twenty-four minds.
   The registry, keyword tables, kinds, council roles and learned memory all
   come from brainRegistry.generated.ts, generated from mcp-server/providers.mjs
   (the single source of truth). Nothing here is connected until its key is set
   in the MCP server's environment (see mcp-server/README.md): every provider
   starts "unlinked", and the panel shows that honestly.

   SHARED RULES (identical in mcp-server/brain.mjs — do not invent different
   ones): for each provider keyword, longest first, skip a keyword that is a
   substring of one already matched; multi-word keywords count 2, single words
   count 1. Ties break by registry order. If every score is 0: lead ChatGPT,
   second Claude, third Perplexity. */

export type BrainProviderStatus = "unlinked" | "linked";

export type BrainProvider = {
  id: string;
  name: string;
  purpose: string;
  bestFor: string[];
  /** Env var (or account link) that connects this provider in the MCP server. */
  linkMethod: string;
  /** Public web app for this provider, or null when there is none to open. */
  website: string | null;
  status: BrainProviderStatus;
};

/** Learned trust: { providerId: { kind: net } }, net = good - bad. */
export type TrustMap = Record<string, Record<string, number>>;

export type BrainRoute = {
  provider: BrainProvider;
  runnerUp: BrainProvider;
  third: BrainProvider;
  kind: string;
  reasons: string[];
};

export type CouncilSeat = {
  seat: number;
  provider: BrainProvider;
  role: string;
  job: string;
  prompt: string;
  website: string | null;
};

export type CouncilPlan = {
  councilId: string;
  task: string;
  kind: string;
  lead: BrainProvider;
  second: BrainProvider;
  third: BrainProvider;
  seats: CouncilSeat[];
  synthesisPrompt: string;
  openQuestions: string[];
};

/** The 17 deck tabs the brain can switch the cockpit to. */
export const BRAIN_TABS: readonly DeckSection[] = deckSections;

/* __BRAIN_PURE_START__
   Everything below this line is pure routing + council planning: no DOM, no
   app imports beyond the generated registry. tests/app-brain.test.ts extracts
   this block and imports it standalone (brainProviders.ts itself cannot be
   imported under node --experimental-strip-types because of the deckSections
   chain), so keep this block free of any other import. */

export const BRAIN_PROVIDERS: BrainProvider[] = BRAIN_REGISTRY.map((p) => ({
  id: p.id,
  name: p.name,
  purpose: p.purpose,
  bestFor: [...p.bestFor],
  linkMethod: p.linkMethod,
  website: p.website,
  status: "unlinked",
}));

function providerById(id: string): BrainProvider {
  const found = BRAIN_PROVIDERS.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown brain provider: ${id}`);
  return found;
}

/* Shared scoring: longest keyword first, so "lyrics" does not also count its
   substring "lyric". Multi-word keywords count 2, single words count 1. */
function scoreKeywords(
  text: string,
  keywords: readonly string[],
): { score: number; hits: string[] } {
  const hits: string[] = [];
  let score = 0;
  for (const keyword of [...keywords].sort((a, b) => b.length - a.length)) {
    if (
      keyword &&
      text.includes(keyword) &&
      !hits.some((matched) => matched.includes(keyword))
    ) {
      hits.push(keyword);
      score += keyword.includes(" ") ? 2 : 1;
    }
  }
  return { score, hits };
}

/** The job kind a task is: the JOB_KINDS category with the most keyword
    hits (same longest-first rule over CATEGORY_KEYWORDS), fallback "general". */
export function kindOfTask(task: string): string {
  const text = task.toLowerCase();
  let best = "general";
  let bestScore = 0;
  for (const kind of JOB_KINDS) {
    const { score } = scoreKeywords(text, CATEGORY_KEYWORDS[kind] ?? []);
    if (score > bestScore) {
      bestScore = score;
      best = kind;
    }
  }
  return best;
}

/* Trust boost: only a provider's own kind counts, clamped to [-3, 3]. */
function trustBoost(providerId: string, taskKind: string, trust?: TrustMap): number {
  if (PROVIDER_KIND[providerId] !== taskKind) return 0;
  const net = trust?.[providerId]?.[taskKind] ?? 0;
  return Math.max(-3, Math.min(3, net));
}

/* Pure keyword router: no network, no keys, no guessing. Final score =
   keyword score + trust boost. If every score is 0, the lead is ChatGPT,
   second is Claude, third is Perplexity. */
export function routeBrain(task: string, trust?: TrustMap): BrainRoute {
  const kind = kindOfTask(task);
  const text = task.toLowerCase();
  const scored = BRAIN_PROVIDERS.map((provider, index) => {
    const { score, hits } = scoreKeywords(text, PROVIDER_KEYWORDS[provider.id] ?? []);
    const boost = trustBoost(provider.id, kind, trust);
    return { provider, index, final: score + boost, hits };
  });
  const ranked = [...scored].sort((a, b) => b.final - a.final || a.index - b.index);
  const allZero = ranked.every((s) => s.final === 0);
  const [first, second, third] = allZero
    ? [providerById("chatgpt"), providerById("claude"), providerById("perplexity")]
    : [ranked[0].provider, ranked[1].provider, ranked[2].provider];
  const leadHits = allZero ? [] : ranked[0].hits;
  const reasons = [
    allZero
      ? "No specialist keyword matched, so the generalist takes it."
      : `Matched ${leadHits.map((h) => `"${h}"`).join(", ")} — ${first.name}'s job.`,
    `Runner-up: ${second.name} — ${second.purpose}`,
  ];
  return { provider: first, runnerUp: second, third, kind, reasons };
}

const TRADING_QUESTION =
  "Live or paper? The repo holds both live-trading config and paper-trading tables, and the scanner's live mode is unverified (the Claude Phase 0 audit claim needs Supabase access to check) — confirm the mode before any trade-related step, and never assume.";

/** Seat the full 24-mind council on a task. The top 3 by final score are
    Lead / Second / Third (job = their purpose); the other 12 use
    COUNCIL_ROLES[provider] verbatim. Seat order: lead, second, third, then
    the remaining 12 in registry order. */
export function planCouncil(task: string, trust?: TrustMap): CouncilPlan {
  const route = routeBrain(task, trust);
  const lead = route.provider;
  const second = route.runnerUp;
  const third = route.third;
  const councilId = `council-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const topThree = [lead, second, third];
  const rest = BRAIN_PROVIDERS.filter((p) => !topThree.some((t) => t.id === p.id));
  const ordered = [...topThree, ...rest];
  const seats: CouncilSeat[] = ordered.map((provider, i) => {
    let role: string;
    let job: string;
    let prompt: string;
    if (i === 0) {
      role = "Lead";
      job = provider.purpose;
      prompt = task;
    } else if (i === 1 || i === 2) {
      role = i === 1 ? "Second" : "Third";
      job = provider.purpose;
      prompt = `Council task: "${task}". You are ${role} — ${provider.purpose} Give only your part, briefly, so the lead can synthesize it into one answer.`;
    } else {
      role = COUNCIL_ROLES[provider.id];
      job = COUNCIL_ROLES[provider.id];
      prompt = `Council task: "${task}". Your seat: ${role} Give only your part, briefly, so the lead can synthesize it into one answer.`;
    }
    return { seat: i + 1, provider, role, job, prompt, website: provider.website };
  });
  const synthesisPrompt =
    `You are the lead mind (${lead.name}) of the neural savant council ${councilId}. ` +
    `The council worked on: "${task}". The other minds' answers come back through the inbox ` +
    `(brain_send, subject ${councilId}) — synthesize them into ONE final answer: keep every ` +
    `sourced fact, drop duplicates, say plainly what is still unverified, and never invent ` +
    `what a mind did not say. If an answer is missing, say so instead of guessing it.\n\nSeats:\n` +
    seats.map((s) => `- ${s.provider.name} — ${s.role}`).join("\n");
  const openQuestions = /trad|buy|sell|paper|live|position|order/i.test(task)
    ? [TRADING_QUESTION]
    : [];
  return {
    councilId,
    task,
    kind: route.kind,
    lead,
    second,
    third,
    seats,
    synthesisPrompt,
    openQuestions,
  };
}

/* Convert the generated memory snapshot's { good, bad } counts into the
   { providerId: { kind: net } } trust map routeBrain/planCouncil take. */
export function netTrustFromSnapshot(snapshot: BrainMemorySnapshot): TrustMap {
  const trust: TrustMap = {};
  for (const [providerId, kinds] of Object.entries(snapshot.trust ?? {})) {
    for (const [kind, counts] of Object.entries(kinds ?? {})) {
      const net = (counts?.good ?? 0) - (counts?.bad ?? 0);
      (trust[providerId] ??= {})[kind] = net;
    }
  }
  return trust;
}
