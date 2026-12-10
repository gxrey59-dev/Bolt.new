import { randomUUID } from 'node:crypto';
import { appendFile, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const WORKERS = 100;
const MAX_ATTEMPTS = 3;
const MAX_CHECKPOINT_AGE_MS = 48 * 60 * 60 * 1000;
export const FEED = 'https://superteam.fun/api/listings?take=100';
const clean = (value, max) => typeof value === 'string' ? value.replace(/[^\p{L}\p{N} .,!?'()/-]/gu, '').trim().slice(0, max) : '';

export function scout(rows, now = Date.now()) {
  if (!Array.isArray(rows)) throw new TypeError('Expected listing array');
  const unique = new Map();
  for (const row of rows.slice(0, WORKERS)) {
    if (!row || typeof row.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,100}$/.test(row.slug)) continue;
    if (!unique.has(row.slug)) unique.set(row.slug, row);
  }
  const sources = [...unique.values()];
  const slots = Array.from({ length: WORKERS }, (_, i) => {
    const row = sources[i];
    const worker = i + 1;
    if (!row) return { worker, state: 'idle' };
    const title = clean(row.title, 110);
    const token = clean(row.token, 12);
    const reward = typeof row.rewardAmount === 'number' || typeof row.rewardAmount === 'string'
      ? Number(row.rewardAmount) : NaN;
    const deadline = typeof row.deadline === 'string' ? Date.parse(row.deadline) : NaN;
    if (!title || !token || !(reward > 0 && Number.isFinite(reward)) || !(deadline > now)
       || !['AGENT_ALLOWED', 'AGENT_ONLY'].includes(row.agentAccess)
       || row.status !== 'OPEN' || row.isWinnersAnnounced !== false) return { worker, state: 'filtered' };
    return { worker, state: 'review', slug: row.slug, title, token, reward, deadline: new Date(deadline).toISOString() };
  });
  return { slots, leads: slots.filter(slot => slot.state === 'review').sort((a,b) => a.deadline.localeCompare(b.deadline)) };
}

class FeedError extends Error {
  constructor(message, retryMs = null) {
    super(message);
    this.retryMs = retryMs;
  }
}

async function readFeed(fetchImpl, attempt, now) {
  const backoff = 250 * 2 ** (attempt - 1);
  let response;
  try {
    response = await fetchImpl(FEED, {
      redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new FeedError('feed connection failed', backoff);
  }
  if (!response.ok) {
    const transient = [408, 429, 500, 502, 503, 504].includes(response.status);
    let delay = backoff;
    const retryAfter = response.headers.get('Retry-After');
    if (retryAfter) {
      const requested = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now();
      if (!Number.isNaN(requested)) delay = Math.max(delay, requested);
    }
    throw new FeedError(`feed returned HTTP ${response.status}`, transient && delay <= 2000 ? delay : null);
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new FeedError('feed JSON is invalid');
    throw new FeedError('feed response interrupted', backoff);
  }
  const rows = Array.isArray(payload) ? payload : (payload?.listings ?? payload?.data);
  if (!Array.isArray(rows) || !rows.slice(0, WORKERS).every(row => row && typeof row.slug === 'string'
      && typeof row.title === 'string' && typeof row.status === 'string' && typeof row.isWinnersAnnounced === 'boolean'
      && Object.hasOwn(row, 'agentAccess') && Object.hasOwn(row, 'deadline')
      && Object.hasOwn(row, 'rewardAmount') && Object.hasOwn(row, 'token'))) {
    throw new FeedError('feed schema is invalid');
  }
  return rows;
}

// Keep only the public listing fields needed to re-run the scout after an outage.
function checkpointRows(rows, leads) {
  return leads.map(({ slug, title, token, reward, deadline }) => {
    const { agentAccess, status, isWinnersAnnounced } = rows.find(row => row.slug === slug);
    return { slug, title, token, rewardAmount: reward, deadline, agentAccess, status, isWinnersAnnounced };
  });
}

/** Validates a stored checkpoint and re-runs the scout on it; null when unusable. */
export function restoreCheckpoint(data, now) {
  try {
    if (!data || data.version !== 1 || data.source !== FEED || !Number.isSafeInteger(data.observedAt)
        || data.observedAt < 0 || data.observedAt > now || now - data.observedAt > MAX_CHECKPOINT_AGE_MS
        || !Array.isArray(data.rows) || data.rows.length > WORKERS) return null;
    const original = scout(data.rows, data.observedAt);
    if (original.leads.length !== data.rows.length) return null;
    return { results: scout(data.rows, now), observedAt: data.observedAt };
  } catch {
    return null;
  }
}

/** Default checkpoint store: one local file, replaced atomically. */
export function fileCheckpoint(path) {
  return {
    async write(record) {
      const tmp = `${path}.${randomUUID()}.local`;
      try {
        await writeFile(tmp, JSON.stringify(record), { flag: 'wx' });
        await rename(tmp, path);
      } finally {
        await rm(tmp, { force: true });
      }
    },
    async read() {
      try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
    },
  };
}

export async function runScout({
  fetchImpl = fetch, wait = sleep, now = Date.now, checkpointPath = '.rise-soldiers.local',
  checkpoint = fileCheckpoint(checkpointPath),
} = {}) {
  let reason;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let rows;
    try {
      rows = await readFeed(fetchImpl, attempt, now);
    } catch (error) {
      if (!(error instanceof FeedError)) throw error;
      reason = error.message;
      if (error.retryMs === null || attempt === MAX_ATTEMPTS) break;
      await wait(error.retryMs);
      continue;
    }
    const observedAt = now();
    const results = scout(rows, observedAt);
    let saved = false;
    try {
      await checkpoint.write({ version: 1, source: FEED, observedAt, rows: checkpointRows(rows, results.leads) });
      saved = true;
    } catch {
      // An unwritable recovery file must not discard a successful live read.
    }
    // rows: the validated public listings, for downstream scouts (e.g. design opportunities).
    return { mode: 'live', results, observedAt, saved, attempts: attempt, rows: rows.slice(0, WORKERS) };
  }
  let stored = null;
  try { stored = await checkpoint.read(); } catch { /* an unreadable store means no fallback */ }
  const restored = restoreCheckpoint(stored, now());
  if (restored) return { mode: 'stale', ...restored, reason, saved: false };
  return { mode: 'unavailable', results: scout([]), reason, saved: false };
}

export function reportScout(scan, now = Date.now()) {
  const { results, mode } = scan;
  const active = results.slots.filter(slot => slot.state !== 'idle').length;
  const lines = ['## RISE opportunity scouts', '', `- Source: ${FEED}`];
  if (mode === 'live') {
    lines.push(`- Live read at ${new Date(scan.observedAt).toISOString()} after ${scan.attempts} attempt(s).`,
      `- Worker slots: ${WORKERS}. Listings assigned: ${active}. Leads for human review: ${results.leads.length}.`);
    if (!scan.saved) lines.push('- Could not save this checkpoint.');
  } else if (mode === 'stale') {
    const age = Math.floor((now - scan.observedAt) / 60_000);
    lines.push(`- STALE — ${scan.reason}. Last successful read: ${new Date(scan.observedAt).toISOString()} (${age} min ago).`,
      `- Live leads verified this run: 0. Historical listings still within their stated deadline: ${results.leads.length}.`);
  } else {
    lines.push(`- Unavailable — ${scan.reason}. No usable checkpoint. Live leads verified this run: 0.`);
  }
  lines.push('- No applications, transactions, spending, or earnings recorded.',
    '- Verify funding, fees and eligibility before any submission.', '',
    ...results.leads.slice(0, 15).map(row => `- ${mode === 'stale' ? '[stale] ' : ''}${row.title} — ${row.reward} ${row.token} listed, deadline ${row.deadline} · ID: ${row.slug}`), '');
  return lines.join('\n');
}

async function run() {
  const scan = await runScout();
  const report = reportScout(scan);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `checkpoint_written=${scan.saved}\n`);
  console.log(report);
  if (scan.mode === 'unavailable') process.exitCode = 1;
}

// Guarded so server runtimes (Deno) can import the scout without running the CLI.
const entry = globalThis.process?.argv?.[1];
if (entry && pathToFileURL(entry).href === import.meta.url) await run();
