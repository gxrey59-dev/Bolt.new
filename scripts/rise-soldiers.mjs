import { scanTaskmarket, taskmarketSummary } from './rise-soldiers-taskmarket.mjs';
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const WORKERS = 100;
const FEED = 'https://superteam.fun/api/listings?take=100';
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
    const reward = Number(row.rewardAmount);
    const deadline = Date.parse(row.deadline);
    if (!title || !token || !(reward > 0 && Number.isFinite(reward)) || !(deadline > now)
       || !['AGENT_ALLOWED', 'AGENT_ONLY'].includes(row.agentAccess)
       || row.status !== 'OPEN' || row.isWinnersAnnounced !== false) return { worker, state: 'filtered' };
    return { worker, state: 'review', slug: row.slug, title, token, reward, deadline: new Date(deadline).toISOString() };
  });
  return { slots, leads: slots.filter(slot => slot.state === 'review').sort((a,b) => a.deadline.localeCompare(b.deadline)) };
}

async function run() {
  const taskmarket = scanTaskmarket();
  let outcome = 'read-only scan complete';
  let results = scout([]);
  try {
    const response = await fetch(FEED, {
      redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error('feed unavailable');
    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : (payload?.listings ?? payload?.data);
    results = scout(rows);
  } catch {
    outcome = 'feed unavailable or changed. No opportunities verified';
  }
  const active = results.slots.filter(slot => slot.state !== 'idle').length;
  const ready = results.leads.slice(0, 15);
  const marketReport = await taskmarket;
  const report = [
    '## RISE opportunity scouts', '',
    `- Status: ${outcome}`,
    `- Worker slots: ${WORKERS}. Listings assigned: ${active}. Leads for human review: ${results.leads.length}.`,
    '- No applications, transactions, spending, or earnings recorded.',
    '- Verify funding, fees and eligibility before any submission.', '',
    ...ready.map(row => `- ${row.title} — ${row.reward} ${row.token} listed, deadline ${row.deadline} · ID: ${row.slug}`),
    '', taskmarketSummary(marketReport),
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
  console.log(taskmarketSummary(marketReport));
  console.log(`${outcome}; ${WORKERS} slots; ${active} assigned; ${results.leads.length} for review`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await run();
