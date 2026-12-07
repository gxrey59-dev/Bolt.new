// App brain: provider routing, real provider calls, and the inter-provider
// message bus. No API keys are ever logged or written to disk. A provider
// that is not linked is reported as unlinked — never faked.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUS_RECIPIENTS,
  BUS_SENDERS,
  CATEGORY_KEYWORDS,
  COUNCIL_ROLES,
  JOB_KINDS,
  PROVIDER_KIND,
  PROVIDERS,
  getProvider,
} from "./providers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_INBOX_PATH = join(HERE, "brain-inbox.jsonl");
export const DEFAULT_MEMORY_PATH = join(HERE, "brain-memory.jsonl");
const FETCH_TIMEOUT_MS = 30_000;

function envOf(env) {
  return env ?? process.env;
}

// --- Shared scoring (identical rule to the UI router) ----------------------
// For each keyword, longest first, skip a keyword that is a substring of
// one already matched; multi-word keywords count 2, single words count 1.
// Ties break by registry order. See providers.mjs for the rule.
function scoreKeywords(text, keywords) {
  const lower = ` ${String(text).toLowerCase()} `;
  const sorted = [...keywords].sort((a, b) => b.length - a.length);
  const matched = [];
  let score = 0;
  for (const keyword of sorted) {
    if (matched.some((m) => m.includes(keyword))) continue; // substring of a match already counted
    if (lower.includes(keyword)) {
      matched.push(keyword);
      score += keyword.includes(" ") ? 2 : 1;
    }
  }
  return { score, hits: matched };
}

/** The JOB_KINDS category with the most keyword hits; "general" if none. */
export function kindOfTask(task) {
  if (!task || typeof task !== "string") return "general";
  let best = "general";
  let bestScore = 0;
  for (const kind of JOB_KINDS) {
    if (kind === "general") continue;
    const { score } = scoreKeywords(task, CATEGORY_KEYWORDS[kind] ?? []);
    if (score > bestScore) {
      bestScore = score;
      best = kind;
    }
  }
  return best;
}

function clampBoost(n) {
  return Math.max(-3, Math.min(3, n));
}

// Trust only counts where the task kind is the provider's primary kind.
// trust is { providerId: { kind: net } }, net = good - bad.
function boostFor(providerId, taskKind, trust) {
  if (taskKind !== PROVIDER_KIND[providerId]) return 0;
  return clampBoost(trust?.[providerId]?.[taskKind] ?? 0);
}

/** Pick the best provider for a task string. No API call is made. */
export function routeTask(task, env = process.env, opts = {}) {
  if (!task || typeof task !== "string" || !task.trim()) {
    return { status: "invalid", message: "task must be a non-empty string" };
  }
  const e = envOf(env ?? opts.env);
  const kind = kindOfTask(task);
  const trust = opts.trust ?? loadTrust(opts.memoryPath ?? e.BRAIN_MEMORY_PATH);
  const scored = PROVIDERS.map((p) => {
    const { score: keywordScore, hits } = scoreKeywords(task, p.keywords);
    const boost = boostFor(p.id, kind, trust);
    return { provider: p, keywordScore, hits, boost, score: keywordScore + boost };
  });
  const scores = Object.fromEntries(scored.map((s) => [s.provider.id, s.score]));
  const keywordScores = Object.fromEntries(scored.map((s) => [s.provider.id, s.keywordScore]));
  const boosts = Object.fromEntries(scored.map((s) => [s.provider.id, s.boost]));
  const sorted = [...scored].sort(
    (a, b) => b.score - a.score || PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider),
  );
  if (scored.every((s) => s.keywordScore === 0)) {
    const generalist = getProvider("chatgpt");
    const writer = getProvider("claude");
    const researcher = getProvider("perplexity");
    return {
      status: "ok",
      task,
      kind,
      provider: "chatgpt",
      provider_name: generalist.name,
      purpose: generalist.purpose,
      runner_up: "claude",
      runner_up_name: writer.name,
      third: "perplexity",
      third_name: researcher.name,
      reasons: ["No specialist keywords matched, so the generalist takes it."],
      scores,
      keyword_scores: keywordScores,
      boosts,
      linked: Boolean(e[generalist.api.env]),
    };
  }
  const [best, runnerUp, third] = sorted;
  const reasons = best.hits.map((h) => `Matched "${h}" — ${best.provider.name}'s job.`);
  if (best.boost !== 0) {
    reasons.push(`Trust ${best.boost > 0 ? "+" : ""}${best.boost} for ${kind} (learned from past feedback).`);
  }
  return {
    status: "ok",
    task,
    kind,
    provider: best.provider.id,
    provider_name: best.provider.name,
    purpose: best.provider.purpose,
    runner_up: runnerUp.provider.id,
    runner_up_name: runnerUp.provider.name,
    third: third.provider.id,
    third_name: third.provider.name,
    reasons,
    scores,
    keyword_scores: keywordScores,
    boosts,
    linked: Boolean(best.provider.api?.env && e[best.provider.api.env]),
  };
}

function unlinked(provider, env, reason) {
  const out = {
    status: "unlinked",
    provider: provider.id,
    provider_name: provider.name,
    reason,
    website: provider.website,
    ready_prompt: null,
  };
  if (provider.link?.env) {
    out.env_var = provider.link.env;
  }
  if (provider.link?.steps) {
    out.how_to_link = provider.link.steps;
  }
  if (provider.link?.docs_url) out.docs_url = provider.link.docs_url;
  return out;
}

function textOfOpenAI(data) {
  return data?.choices?.[0]?.message?.content ?? null;
}

function textOfAnthropic(data) {
  const blocks = data?.content ?? [];
  return blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n") || null;
}

function textOfGoogle(data) {
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? null;
}

// Perplexity Agent API (POST /v1/agent) — NOT Chat Completions.
// Request: { input, effort, max_output_tokens }. Response: { object: "response",
// output: [ { type: "message", content: [{ type: "output_text", text, annotations }] },
//           { type: "search_results", results: [{ id, title, url, snippet, date,
//             last_updated, source }] } ] }.
// Answer text carries inline [web:N] markers that point at search_results ids.
// If no search_results item came back, fall back to the url_citation annotations.
function parsePerplexityAgent(data) {
  const items = Array.isArray(data?.output) ? data.output : [];
  const answer = items
    .filter((it) => it?.type === "message")
    .flatMap((it) => it?.content ?? [])
    .filter((c) => c?.type === "output_text")
    .map((c) => c.text)
    .join("\n") || null;
  let citations = items
    .filter((it) => it?.type === "search_results")
    .flatMap((it) => it?.results ?? [])
    .map((r) => ({
      id: r.id ?? null,
      title: r.title ?? null,
      url: r.url ?? null,
      snippet: r.snippet ?? null,
      date: r.date ?? null,
      last_updated: r.last_updated ?? null,
      source: r.source ?? null,
    }))
    .filter((c) => c.url);
  if (citations.length === 0) {
    citations = items
      .filter((it) => it?.type === "message")
      .flatMap((it) => it?.content ?? [])
      .filter((c) => c?.type === "output_text")
      .flatMap((c) => c.annotations ?? [])
      .filter((a) => a?.type === "url_citation" && a.url)
      .map((a) => ({ id: null, title: a.title ?? null, url: a.url, snippet: null, date: null, last_updated: null, source: "web" }));
  }
  return { answer, citations };
}

async function postJson(url, { headers, body, fetchFn, signal }) {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error body */ }
  return { res, data };
}

function errorFrom(res, data) {
  const detail = data?.error?.message ?? data?.error ?? data?.message ?? `HTTP ${res.status}`;
  return { status: "error", http_status: res.status, message: String(detail).slice(0, 500) };
}

/**
 * Ask one provider. If its key is set, call its real HTTPS endpoint.
 * If not, return unlinked with the exact env var and a ready-to-paste prompt.
 * The returned `answer` is only ever text that provider actually returned.
 */
export async function askProvider(providerId, prompt, opts = {}) {
  const env = envOf(opts.env);
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const provider = getProvider(providerId);
  if (!provider) {
    return { status: "invalid", provider: providerId, message: `Unknown provider "${providerId}". Known: ${PROVIDERS.map((p) => p.id).join(", ")}` };
  }
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    return { status: "invalid", provider: providerId, message: "prompt must be a non-empty string" };
  }
  if (!provider.api) {
    return { ...unlinked(provider, env, `${provider.name} has no public chat API this server can call. Use it in its own app.`), ready_prompt: prompt };
  }
  const key = env[provider.api.env];
  if (!key) {
    return { ...unlinked(provider, env, `No API key set. Set ${provider.api.env} to link ${provider.name}.`), ready_prompt: prompt };
  }
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    if (provider.api.kind === "openai") {
      const { res, data } = await postJson(provider.api.url, {
        fetchFn,
        signal,
        headers: { Authorization: `Bearer ${key}` },
        body: { model: provider.api.model, messages: [{ role: "user", content: prompt }], temperature: 0.7 },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      const answer = textOfOpenAI(data);
      return answer
        ? { status: "ok", provider: providerId, provider_name: provider.name, model: provider.api.model, answer }
        : { status: "error", provider: providerId, message: "Provider returned no text." };
    }
    if (provider.api.kind === "perplexity-agent") {
      const { res, data } = await postJson(provider.api.url, {
        fetchFn,
        signal,
        headers: { Authorization: `Bearer ${key}` },
        body: {
          input: prompt,
          effort: provider.api.effort ?? "fast",
          max_output_tokens: 4096,
          instructions: "Answer with inline citations [web:N] for every sourced claim.",
        },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      if (data?.error?.message) {
        return { status: "error", provider: providerId, message: String(data.error.message).slice(0, 500) };
      }
      const { answer, citations } = parsePerplexityAgent(data);
      return answer
        ? {
            status: "ok",
            provider: providerId,
            provider_name: provider.name,
            model: data?.model ?? provider.api.effort ?? "agent-api",
            effort: data?.effort ?? provider.api.effort ?? "fast",
            answer,
            citations,
          }
        : { status: "error", provider: providerId, message: "Provider returned no text." };
    }
    if (provider.api.kind === "anthropic") {
      const { res, data } = await postJson(provider.api.url, {
        fetchFn,
        signal,
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: { model: provider.api.model, max_tokens: 4096, messages: [{ role: "user", content: prompt }] },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      const answer = textOfAnthropic(data);
      return answer
        ? { status: "ok", provider: providerId, provider_name: provider.name, model: provider.api.model, answer }
        : { status: "error", provider: providerId, message: "Provider returned no text." };
    }
    if (provider.api.kind === "google") {
      const { res, data } = await postJson(provider.api.url, {
        fetchFn,
        signal,
        headers: { "x-goog-api-key": key },
        body: { contents: [{ parts: [{ text: prompt }] }] },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      const answer = textOfGoogle(data);
      return answer
        ? { status: "ok", provider: providerId, provider_name: provider.name, model: provider.api.model, answer }
        : { status: "error", provider: providerId, message: "Provider returned no text." };
    }
    if (provider.api.kind === "anythingllm") {
      const base = (env.ANYTHINGLLM_URL ?? "http://localhost:3001").replace(/\/$/, "");
      const slug = env.ANYTHINGLLM_WORKSPACE_SLUG;
      if (!slug) {
        return { ...unlinked(provider, env, "ANYTHINGLLM_WORKSPACE_SLUG is not set — the server does not know which workspace to ask."), ready_prompt: prompt };
      }
      const { res, data } = await postJson(`${base}/api/v1/workspace/${encodeURIComponent(slug)}/chat`, {
        fetchFn,
        signal,
        headers: { Authorization: `Bearer ${key}` },
        body: { message: prompt, mode: "chat" },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      const answer = data?.textResponse ?? null;
      return answer
        ? { status: "ok", provider: providerId, provider_name: provider.name, model: `workspace:${slug}`, answer }
        : { status: "error", provider: providerId, message: "Provider returned no text." };
    }
    if (provider.api.kind === "manus") {
      // Manus is task-based, not chat: create a task, then poll briefly.
      const { res, data } = await postJson("https://api.manus.ai/v2/task.create", {
        fetchFn,
        signal,
        headers: { API_KEY: key },
        body: { message: prompt, agentProfile: "manus-1.6" },
      });
      if (!res.ok) return { status: "error", provider: providerId, ...errorFrom(res, data) };
      const taskId = data?.task_id ?? data?.id ?? null;
      if (!taskId) return { status: "error", provider: providerId, message: "Manus created no task id." };
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5000));
        const poll = await fetchFn(`https://api.manus.ai/v2/task.listMessages?task_id=${encodeURIComponent(taskId)}&order=desc&limit=5`, {
          headers: { API_KEY: key },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        if (!poll?.ok) break;
        const messages = await poll.json().catch(() => null);
        const done = (messages?.messages ?? messages ?? []).find((m) => m?.type === "structured_output_result" || m?.content);
        if (done?.content) {
          return { status: "ok", provider: providerId, provider_name: provider.name, model: "manus-1.6", task_id: taskId, answer: typeof done.content === "string" ? done.content : JSON.stringify(done.content) };
        }
      }
      return { status: "pending", provider: providerId, provider_name: provider.name, task_id: taskId, message: "Manus is still working on the task. Poll task.listMessages with this task_id for the result." };
    }
    return { status: "error", provider: providerId, message: `Unsupported API kind "${provider.api.kind}".` };
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      return { status: "error", provider: providerId, message: `${provider.name} did not answer within ${FETCH_TIMEOUT_MS / 1000}s.` };
    }
    return { status: "error", provider: providerId, message: String(err?.message ?? err).slice(0, 500) };
  }
}

// --- Message bus (append-only JSONL) ---------------------------------------

function inboxPath(opts) {
  return opts?.inboxPath ?? opts?.env?.BRAIN_INBOX_PATH ?? DEFAULT_INBOX_PATH;
}

export function sendMessage({ from, to, subject, body }, opts = {}) {
  if (!BUS_SENDERS.includes(from)) {
    return { status: "invalid", message: `Unknown sender "${from}". Known: ${BUS_SENDERS.join(", ")}` };
  }
  if (!BUS_RECIPIENTS.includes(to)) {
    return { status: "invalid", message: `Unknown recipient "${to}". Known: ${BUS_RECIPIENTS.join(", ")}` };
  }
  if (!subject || typeof subject !== "string" || !body || typeof body !== "string") {
    return { status: "invalid", message: "subject and body must be non-empty strings" };
  }
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ts: new Date().toISOString(),
    from,
    to,
    subject,
    body,
  };
  appendFileSync(inboxPath(opts), JSON.stringify(entry) + "\n", "utf8");
  return { status: "ok", ...entry };
}

export function broadcastMessage({ from, subject, body }, opts = {}) {
  return sendMessage({ from, to: "all", subject, body }, opts);
}

export function listInbox({ for: recipient }, opts = {}) {
  if (!BUS_RECIPIENTS.includes(recipient) && recipient !== "all") {
    return { status: "invalid", message: `Unknown recipient "${recipient}".` };
  }
  const path = inboxPath(opts);
  if (!existsSync(path)) return { status: "ok", for: recipient, count: 0, messages: [] };
  const messages = readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean)
    .filter((m) => recipient === "all" || m.to === recipient || m.to === "all");
  return { status: "ok", for: recipient, count: messages.length, messages };
}

// --- Memory (brain-memory.jsonl) + trust ----------------------------------

function memoryPath(opts) {
  return opts?.memoryPath ?? opts?.env?.BRAIN_MEMORY_PATH ?? DEFAULT_MEMORY_PATH;
}

function readMemoryEntries(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean);
}

/**
 * Trust learned from feedback: { providerId: { kind: net } }, net = good - bad.
 * Used by routeTask / planCouncil / brainThink. Reads opts.memoryPath, else
 * the BRAIN_MEMORY_PATH env var, else the default brain-memory.jsonl when it
 * exists ({} when it does not).
 */
export function loadTrust(path) {
  const trust = {};
  for (const e of readMemoryEntries(path ?? DEFAULT_MEMORY_PATH)) {
    if (e.type !== "feedback" || !e.provider || !e.kind || !e.outcome) continue;
    if (e.outcome !== "good" && e.outcome !== "bad") continue;
    trust[e.provider] ??= {};
    trust[e.provider][e.kind] = (trust[e.provider][e.kind] ?? 0) + (e.outcome === "good" ? 1 : -1);
  }
  return trust;
}

function trustCellFor(path, provider, kind) {
  let good = 0;
  let bad = 0;
  for (const e of readMemoryEntries(path)) {
    if (e.type !== "feedback" || e.provider !== provider || e.kind !== kind) continue;
    if (e.outcome === "good") good += 1;
    if (e.outcome === "bad") bad += 1;
  }
  const net = good - bad;
  return { good, bad, net, boost: clampBoost(net) };
}

export function recordFeedback({ council_id, provider, task, outcome, note }, opts = {}) {
  const p = getProvider(provider);
  if (!p) {
    return { status: "invalid", message: `Unknown provider "${provider}". Known: ${PROVIDERS.map((x) => x.id).join(", ")}` };
  }
  if (outcome !== "good" && outcome !== "bad") {
    return { status: "invalid", message: `outcome must be "good" or "bad", got "${outcome}".` };
  }
  if (!task || typeof task !== "string" || !task.trim()) {
    return { status: "invalid", message: "task must be a non-empty string" };
  }
  const kind = kindOfTask(task);
  const entry = {
    type: "feedback",
    ts: new Date().toISOString(),
    council_id: council_id ?? null,
    provider,
    task,
    kind,
    outcome,
  };
  if (note) entry.note = note;
  const path = memoryPath(opts);
  appendFileSync(path, JSON.stringify(entry) + "\n", "utf8");
  return {
    status: "ok",
    entry,
    provider,
    provider_name: p.name,
    kind,
    trust: trustCellFor(path, provider, kind),
  };
}

export function readMemory({ provider } = {}, opts = {}) {
  const path = memoryPath(opts);
  const entries = readMemoryEntries(path);
  const feedback = entries.filter((e) => e.type === "feedback");
  const inScope = (e) => !provider || e.provider === provider;
  const trust = {};
  for (const e of feedback) {
    if (!inScope(e) || !e.provider || !e.kind || !e.outcome) continue;
    trust[e.provider] ??= {};
    trust[e.provider][e.kind] ??= { good: 0, bad: 0, net: 0, boost: 0 };
    const cell = trust[e.provider][e.kind];
    if (e.outcome === "good") cell.good += 1;
    if (e.outcome === "bad") cell.bad += 1;
    cell.net = cell.good - cell.bad;
    cell.boost = clampBoost(cell.net);
  }
  // Recent councils: last 10 distinct council_ids, most recent first.
  const byCouncil = new Map();
  for (const e of feedback) {
    if (!inScope(e) || !e.council_id) continue;
    if (!byCouncil.has(e.council_id)) {
      byCouncil.set(e.council_id, { council_id: e.council_id, task: e.task ?? null, outcomes: [] });
    }
    const council = byCouncil.get(e.council_id);
    council.task = e.task ?? council.task;
    council.outcomes.push({
      provider: e.provider,
      kind: e.kind ?? null,
      outcome: e.outcome,
      ts: e.ts ?? null,
      ...(e.note ? { note: e.note } : {}),
    });
  }
  const councils = [...byCouncil.values()].reverse().slice(0, 10);
  const lessons = [];
  for (const [pid, kinds] of Object.entries(trust)) {
    const name = getProvider(pid)?.name ?? pid;
    for (const [kind, cell] of Object.entries(kinds)) {
      if (cell.net >= 2) lessons.push(`${name} is trusted for ${kind} (${cell.net} good).`);
      if (cell.net <= -2) lessons.push(`${name} struggled with ${kind} (${cell.net}).`);
    }
  }
  for (const e of feedback) {
    if (inScope(e) && e.note) lessons.push(e.note);
  }
  return {
    status: "ok",
    trust,
    councils,
    lessons: lessons.slice(-8),
    counts: { feedback: feedback.filter(inScope).length, councils: byCouncil.size, providers: Object.keys(trust).length },
  };
}

// --- Council (neural savant): all 15 minds on one task ---------------------

const TRADING_OPEN_QUESTION =
  "Live or paper? The repo holds both live-trading config and paper-trading tables, and the scanner's live mode is unverified (the Claude Phase 0 audit claim needs Supabase access to check) — confirm the mode before any trade-related step, and never assume.";

function newCouncilId() {
  return `council-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function trustOf(opts) {
  if (opts?.trust) return opts.trust;
  return loadTrust(opts?.memoryPath ?? opts?.env?.BRAIN_MEMORY_PATH);
}

function scoredProviders(task, kind, trust) {
  return PROVIDERS.map((p) => {
    const { score: keywordScore, hits } = scoreKeywords(task, p.keywords);
    const boost = boostFor(p.id, kind, trust);
    return { provider: p, keywordScore, hits, boost, score: keywordScore + boost };
  }).sort((a, b) => b.score - a.score || PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider));
}

function buildSynthesisPrompt({ leadName, councilId, task, answers }) {
  const lines = answers.map((a) => `- ${a.name}: ${a.answer ?? "not yet filed"}`).join("\n");
  return `You are the lead mind (${leadName}) of the neural savant council ${councilId}. The council worked on: "${task}". Here are the other minds' answers (live answers where linked; 'not yet filed' where unlinked — file them with brain_send, subject ${councilId}, and they will appear here):\n${lines}\nSynthesize them into ONE final answer: keep every sourced fact, drop duplicates, say plainly what is still unverified, and never invent what a mind did not say. If an answer is missing, say so instead of guessing it.`;
}

/**
 * Plan a 15-seat council for a task. Pure planning — no provider is called.
 * opts.minds (optional array of provider ids): the lead is the first listed
 * valid mind, second/third by score among the rest. All 15 are seated either way.
 */
export function planCouncil(task, opts = {}) {
  if (!task || typeof task !== "string" || !task.trim()) {
    return { status: "invalid", message: "task must be a non-empty string" };
  }
  const kind = kindOfTask(task);
  const trust = trustOf(opts);
  const sorted = scoredProviders(task, kind, trust);
  const minds = Array.isArray(opts.minds) ? opts.minds.filter((id) => getProvider(id)) : [];
  let lead;
  let second;
  let third;
  if (minds.length > 0) {
    lead = getProvider(minds[0]);
    const rest = sorted.filter((s) => s.provider.id !== lead.id);
    second = rest[0].provider;
    third = rest[1].provider;
  } else if (sorted.every((s) => s.keywordScore === 0)) {
    lead = getProvider("chatgpt");
    second = getProvider("claude");
    third = getProvider("perplexity");
  } else {
    [lead, second, third] = sorted.slice(0, 3).map((s) => s.provider);
  }
  const councilId = newCouncilId();
  const order = [lead, second, third, ...PROVIDERS.filter((p) => p !== lead && p !== second && p !== third)];
  const seats = order.map((p, i) => {
    const role = i === 0 ? "Lead" : i === 1 ? "Second" : i === 2 ? "Third" : COUNCIL_ROLES[p.id];
    const job = i < 3 ? p.purpose : COUNCIL_ROLES[p.id];
    const prompt = i === 0
      ? task
      : i < 3
        ? `Council task: "${task}". You are ${role} — ${p.purpose} Give only your part, briefly, so the lead can synthesize it into one answer.`
        : `Council task: "${task}". Your seat: ${role} Give only your part, briefly, so the lead can synthesize it into one answer.`;
    return {
      seat: i + 1,
      provider: p.id,
      provider_name: p.name,
      role,
      job,
      prompt,
      website: p.website ?? null,
      file_to: i < order.length - 1 ? order[i + 1].id : "brain",
      file_subject: councilId,
    };
  });
  const openQuestions = /trad|buy|sell|paper|live|position|order/i.test(task) ? [TRADING_OPEN_QUESTION] : [];
  return {
    status: "ok",
    council_id: councilId,
    task,
    kind,
    lead: lead.id,
    lead_name: lead.name,
    second: second.id,
    second_name: second.name,
    third: third.id,
    third_name: third.name,
    seats,
    open_questions: openQuestions,
    scores: Object.fromEntries(sorted.map((s) => [s.provider.id, s.score])),
    boosts: Object.fromEntries(sorted.map((s) => [s.provider.id, s.boost])),
  };
}

/**
 * Run a council: file the plan in the inbox, ask every seat in order, and
 * return the seats with their results plus a synthesis prompt for the lead.
 * A seat's answer is only ever text its provider actually returned; an
 * unlinked seat yields its ready prompt, website, and how-to-link instead.
 */
export async function brainThink(task, opts = {}) {
  if (!task || typeof task !== "string" || !task.trim()) {
    return { status: "invalid", message: "task must be a non-empty string" };
  }
  const plan = planCouncil(task, opts);
  if (plan.status !== "ok") return plan;
  sendMessage(
    {
      from: "brain",
      to: "brain",
      subject: plan.council_id,
      body: JSON.stringify({
        type: "council_plan",
        council_id: plan.council_id,
        task,
        lead: plan.lead,
        seats: plan.seats.map((s) => s.provider),
      }),
    },
    opts,
  );
  const seats = [];
  let linkedCount = 0;
  let unlinkedCount = 0;
  for (const seat of plan.seats) {
    const res = await askProvider(seat.provider, seat.prompt, opts);
    const out = { ...seat };
    if (res.status === "ok") {
      out.status = "linked";
      out.answer = res.answer;
      if (res.citations) out.citations = res.citations;
      if (res.model) out.model = res.model;
      linkedCount += 1;
    } else if (res.status === "unlinked") {
      out.status = "unlinked";
      out.ready_prompt = res.ready_prompt ?? seat.prompt;
      out.website = res.website ?? seat.website;
      if (res.reason) out.reason = res.reason;
      if (res.env_var) out.env_var = res.env_var;
      if (res.how_to_link) out.how_to_link = res.how_to_link;
      if (res.docs_url) out.docs_url = res.docs_url;
      unlinkedCount += 1;
    } else if (res.status === "pending") {
      out.status = "pending";
      out.message = res.message ?? null;
      if (res.task_id) out.task_id = res.task_id;
    } else {
      out.status = "error";
      out.message = res.message ?? "Provider call failed.";
    }
    seats.push(out);
  }
  const others = seats
    .filter((s) => s.provider !== plan.lead)
    .map((s) => ({ name: s.provider_name, answer: s.status === "linked" ? s.answer : null }));
  return {
    status: "ok",
    council_id: plan.council_id,
    task,
    kind: plan.kind,
    lead: plan.lead,
    lead_name: plan.lead_name,
    seats,
    synthesis_prompt: buildSynthesisPrompt({ leadName: plan.lead_name, councilId: plan.council_id, task, answers: others }),
    open_questions: plan.open_questions,
    linked_count: linkedCount,
    unlinked_count: unlinkedCount,
  };
}

function seatRole(seatIds, index, providerId) {
  if (index === 0) return "Lead";
  if (index === 1) return "Second";
  if (index === 2) return "Third";
  return COUNCIL_ROLES[providerId];
}

/**
 * Where a council stands: which seats have filed an answer in the inbox
 * (subject = council_id, from = that provider), who is next, and the
 * synthesis prompt + assembled answer built from what is filed so far.
 */
export function councilStatus(councilId, opts = {}) {
  if (!councilId || typeof councilId !== "string") {
    return { status: "invalid", message: "council_id must be a non-empty string" };
  }
  const inbox = listInbox({ for: "all" }, opts);
  const messages = inbox.messages ?? [];
  const withSubject = messages.filter((m) => m.subject === councilId);
  const planMsg = withSubject.find((m) => {
    if (m.from !== "brain") return false;
    try {
      const body = JSON.parse(m.body);
      return body?.type === "council_plan" && body?.council_id === councilId;
    } catch {
      return false;
    }
  });
  if (!planMsg) {
    return {
      status: "unknown",
      message: `No council plan found for ${councilId} — councils created by brain_think file their plan in the inbox.`,
      filed: withSubject,
    };
  }
  let plan = null;
  try { plan = JSON.parse(planMsg.body); } catch { /* handled below */ }
  const seatIds = Array.isArray(plan?.seats) ? plan.seats.filter((id) => getProvider(id)) : [];
  if (seatIds.length === 0) {
    return {
      status: "unknown",
      message: `No council plan found for ${councilId} — councils created by brain_think file their plan in the inbox.`,
      filed: withSubject,
    };
  }
  const task = plan.task ?? "";
  const lead = plan.lead ?? seatIds[0];
  const leadProvider = getProvider(lead);
  const answers = new Map(); // provider id -> latest filed message
  for (const m of withSubject) {
    if (m === planMsg) continue;
    if (seatIds.includes(m.from)) answers.set(m.from, m);
  }
  const filed = [];
  const waiting = [];
  for (let i = 0; i < seatIds.length; i += 1) {
    const id = seatIds[i];
    const p = getProvider(id);
    const msg = answers.get(id);
    if (msg) {
      filed.push({ seat: i + 1, provider: id, provider_name: p.name, body: msg.body, ts: msg.ts ?? null, id: msg.id ?? null });
    } else {
      waiting.push(id);
    }
  }
  const nextSeat = waiting.length > 0 ? waiting[0] : null;
  let nextStep = null;
  if (nextSeat) {
    const p = getProvider(nextSeat);
    const idx = seatIds.indexOf(nextSeat);
    nextStep = `Ask ${p.name} (${seatRole(seatIds, idx, nextSeat)}) — paste the prompt at ${p.website ?? "the app"}, file the answer with brain_send, subject ${councilId}`;
  }
  const others = seatIds
    .filter((id) => id !== lead)
    .map((id) => {
      const p = getProvider(id);
      const msg = answers.get(id);
      return { name: p.name, answer: msg ? msg.body : null };
    });
  const assembled = filed.map((f) => `${f.provider_name}:\n${f.body}`).join("\n\n");
  return {
    status: "ok",
    council_id: councilId,
    task,
    kind: kindOfTask(task),
    lead,
    lead_name: leadProvider?.name ?? lead,
    filed,
    waiting,
    answered_count: filed.length,
    waiting_count: waiting.length,
    next_step: nextStep,
    synthesis_prompt: buildSynthesisPrompt({ leadName: leadProvider?.name ?? lead, councilId, task, answers: others }),
    assembled,
    ready_to_synthesize: waiting.length === 0,
  };
}

// --- Link status ------------------------------------------------------------

export function brainStatus(env = process.env) {
  const e = envOf(env);
  const providers = PROVIDERS.map((p) => {
    if (!p.api) {
      return { id: p.id, name: p.name, status: "unlinked", reason: "No public chat API — use in its own app.", env_var: p.link.env, docs_url: p.link.docs_url };
    }
    const linked = Boolean(e[p.api.env]);
    const extra = p.id === "anythingllm"
      ? { needs: ["ANYTHINGLLM_API_KEY", "ANYTHINGLLM_URL", "ANYTHINGLLM_WORKSPACE_SLUG"], has_workspace: Boolean(e.ANYTHINGLLM_WORKSPACE_SLUG) }
      : {};
    return {
      id: p.id,
      name: p.name,
      status: linked ? "linked" : "unlinked",
      env_var: p.api.env,
      docs_url: p.link.docs_url,
      ...(linked ? {} : { how_to_link: p.link.steps }),
      ...extra,
    };
  });
  const appMissing = [
    ["SUPABASE_URL", e.SUPABASE_URL ?? e.VITE_SUPABASE_URL],
    ["SUPABASE_ANON_KEY", e.SUPABASE_ANON_KEY ?? e.VITE_SUPABASE_ANON_KEY],
    ["PITLANE_OPERATOR_JWT", e.PITLANE_OPERATOR_JWT],
  ].filter(([, v]) => !v).map(([k]) => k);
  return {
    status: "ok",
    providers,
    linked_count: providers.filter((p) => p.status === "linked").length,
    total_providers: providers.length,
    app: appMissing.length === 0
      ? { status: "linked", supabase_url: e.SUPABASE_URL ?? e.VITE_SUPABASE_URL }
      : { status: "unlinked", missing: appMissing, how_to_link: "Set SUPABASE_URL, SUPABASE_ANON_KEY and PITLANE_OPERATOR_JWT in the server environment. The JWT is the operator's Supabase session token — never paste it in chat." },
  };
}
