import { scoutRecovery } from '../../lib/scoutRecovery.ts';
import type { PowerId, PowerResult } from './types.ts';

type SourceName = 'Superteam' | 'MoltJobs';
type Row = Record<string, unknown>;
interface Feed {
  name: SourceName;
  state: PowerResult['state'];
  at: string | null;
  next: string | null;
  checked: number | null;
  status: string;
}

interface Candidate {
  slug: string;
  title: string;
  deadline: number;
  lane: 'agent' | 'human';
}

const record = (v: unknown): Row =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const count = (v: unknown, max = 100): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= max;
const date = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)) return null;
  const value = Date.parse(v);
  return Number.isFinite(value) ? new Date(value).toISOString() : null;
};

function feed(name: SourceName, outcome: unknown, stamp: unknown, next: unknown, checked: unknown, now: number): Feed {
  const parsed = date(stamp);
  const at = parsed && Date.parse(parsed) <= now ? parsed : null;
  const base = { name, at, next: date(next), checked: count(checked) ? checked : null };
  if (!at || !count(checked) ||
    !['complete', 'retry', 'queued', 'scheduled'].includes(String(outcome))) {
    return { ...base, state: 'unavailable', status: 'No valid completed report' };
  }
  const info = scoutRecovery(outcome as 'complete' | 'retry' | 'queued' | 'scheduled', at, false, now);
  return { ...base, state: info.current ? 'verified' : 'stale', status: info.status };
}

function readShortlist(evidence: Row, checked: number | null): Candidate[] | null {
  if (checked === null) return null;
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  for (const lane of ['agent', 'human'] as const) {
    const list = lane === 'agent' ? evidence.reviewCandidates : evidence.humanReviewCandidates;
    if (!Array.isArray(list) || list.length > 10) return null;
    for (const item of list) {
      const { slug, title, deadline } = record(item);
      const at = date(deadline);
      if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,100}$/.test(slug) || seen.has(slug)
        || typeof title !== 'string' || !title.trim() || title.length > 110 || !at) return null;
      seen.add(slug);
      candidates.push({ slug, title: title.trim(), deadline: Date.parse(at), lane });
    }
  }
  return candidates.length <= checked ? candidates : null;
}

const lastObserved = (feeds: Feed[]) =>
  feeds.map(f => f.at).filter((v): v is string => v !== null).sort()[0] ?? null;

export function noEvidence(id: PowerId, summary: string, feeds: Feed[] = []): PowerResult {
  return { id, state: feeds.length > 0 && feeds.every(f => f.state !== 'unavailable') && feeds.some(f => f.state === 'stale')
    ? 'stale' : 'unavailable', summary, details: feeds.map(f => `${f.name} · ${f.status}`),
    sources: feeds.map(f => f.name), observedAt: lastObserved(feeds), signal: null };
}

export function evaluatePower(id: PowerId, raw: unknown, now = Date.now()): PowerResult {
  const data = record(raw), evidence = record(data.latestEvidence), bridge = record(data.headlessBridge);
  const discovery = bridge.source === 'moltjobs' && bridge.mode === 'discovery_only' && bridge.submissionsEnabled === false;
  const report = discovery ? record(bridge.report) : {};
  let primaryOutcome: unknown = null;
  if (typeof data.pending === 'boolean' && count(data.failures, 5)) {
    primaryOutcome = data.pending ? 'queued' : data.failures ? 'retry' : data.latestOutcome;
  }
  const primary = feed('Superteam', primaryOutcome, data.lastSuccessAt, data.nextRunAt, evidence.listingsChecked, now);
  const secondary = feed('MoltJobs', bridge.outcome, bridge.lastCompletedAt, bridge.nextRunAt, report.checked, now);
  const both = [primary, secondary];
  const healthy = both.filter(f => f.state === 'verified');
  const summaryLines = both.map(f => `${f.name} · ${f.status}`);
  const success = (feeds: Feed[], signal: number, summary: string, details: string[]): PowerResult => ({
    id, state: 'verified', sources: feeds.map(f => f.name), observedAt: lastObserved(feeds), signal, summary, details,
  });
  const needs = (feeds: Feed[]) => noEvidence(id, 'This operation needs a current scout report.', feeds);
  if (!healthy.length) {
    if (id === 'shield') return needs([secondary]);
    if (['trace', 'route', 'phase', 'focus'].includes(id)) return needs([primary]);
    return needs(both);
  }

  switch (id) {
    case 'sense':
      return success(healthy, healthy.length, `${healthy.length} of 2 sources have current scans.`, summaryLines);
    case 'charge': {
      const size = healthy.reduce((sum, f) => sum + (f.checked ?? 0), 0);
      return success(healthy, size, `${size} listing rows inspected across the current reports.`,
        healthy.map(f => `${f.name} inspected ${f.checked} rows in its last scan.`));
    }
    case 'link': {
      if (healthy.length !== 2) return needs(both);
      const seconds = Math.floor(Math.abs(Date.parse(primary.at!) - Date.parse(secondary.at!)) / 1000);
      return success(both, seconds, `The independent scans completed ${seconds} seconds apart.`,
        both.map(f => `${f.name} completed at ${f.at}.`));
    }
    case 'adapt': {
      const freshest = [...healthy].sort((a, b) => b.at!.localeCompare(a.at!))[0];
      return success([freshest], freshest.name === 'Superteam' ? 1 : 2, `Selected ${freshest.name}, the most recent usable source.`, summaryLines);
    }
    case 'restore': {
      const usable = healthy.filter(f => f.next && Date.parse(f.next) >= Date.parse(f.at!));
      if (!usable.length) return noEvidence(id, 'The scout checkpoints have no valid recovery schedule.', healthy);
      return success(usable, usable.length, `${usable.length} current scout checkpoints have a recorded next check.`,
        usable.map(f => `${f.name} saved at ${f.at}. Scheduled check ${f.next}.`));
    }
    case 'shield': {
      if (secondary.state !== 'verified') return needs([secondary]);
      const groups = [report.unfunded, report.invalid, report.duplicateRows, report.notClientBid, report.providerFunded];
      if (!groups.every(v => count(v)) || groups.reduce((n, value) => n + value, 0) !== secondary.checked) {
        return noEvidence(id, 'MoltJobs discovery counts could not be reconciled.', [secondary]);
      }
      const held = groups[0] + groups[1] + groups[2] + groups[3];
      return success([secondary], held, `${held} of ${secondary.checked} rows were excluded by discovery filters.`, [
        `${report.unfunded} unfunded · ${report.invalid} invalid · ${report.duplicateRows} duplicate · ${report.notClientBid} outside client bidding.`,
        `${report.providerFunded} flagged as funded by the provider. Funding and permission to bid require separate verification.`,
      ]);
    }
  }

  if (primary.state !== 'verified') return needs([primary]);
  const candidates = readShortlist(evidence, primary.checked);
  if (!candidates) return noEvidence(id, 'The Superteam shortlist is incomplete or inconsistent.', [primary]);
  const open = candidates.filter(row => row.deadline > now)
    .sort((a, b) => a.deadline - b.deadline || a.slug.localeCompare(b.slug));
  const agent = open.filter(row => row.lane === 'agent'), human = open.filter(row => row.lane === 'human');
  if (id === 'phase') {
    const expired = candidates.length - open.length;
    return success([primary], open.length, `${open.length} shortlisted deadlines remain open. ${expired} have passed.`,
      [`${agent.length} open agent listings · ${human.length} open human listings.`]);
  }
  if (!open.length) return noEvidence(id, 'No shortlisted opportunity has a remaining deadline.', [primary]);
  if (id === 'route') {
    const lane = agent.length ? 'agent' : 'human';
    const routed = lane === 'agent' ? agent : human;
    return success([primary], routed.length, `Selected ${lane} review for ${routed.length} open listing(s).`,
      [`First by deadline: ${routed[0].title}`, 'Review eligibility and terms before submission.']);
  }
  const first = open[0];
  const stamp = new Date(first.deadline).toISOString();
  if (id === 'trace') {
    return success([primary], first.lane === 'agent' ? 1 : 2, `Traced “${first.title}” through discovery.`,
      [`Superteam listing ${first.slug} → ${first.lane} review shortlist → deadline ${stamp}.`,
        'The scout records discovery only. Assignment and settlement require separate evidence.']);
  }
  if (id === 'focus') {
    const minutes = Math.min(1_000_000, Math.ceil((first.deadline - now) / 60_000));
    return success([primary], minutes, `Earliest shortlisted deadline: ${first.title}.`,
      [`${stamp} · ${first.lane} review.`]);
  }
  return noEvidence(id, 'Unknown operating power.');
}
