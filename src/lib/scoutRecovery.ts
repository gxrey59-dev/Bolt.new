type ScoutOutcome = 'complete' | 'queued' | 'retry' | 'scheduled' | null;

// The database scouts run hourly. Allow a full extra cycle before flagging a late report.
const maximumReportAge = 2 * 60 * 60 * 1000;

export function scoutRecovery(outcome: ScoutOutcome, completedAt: string | null, disconnected: boolean, now = Date.now()) {
  const completed = Date.parse(completedAt ?? '');
  const recent = Number.isFinite(completed) && completed <= now && now - completed <= maximumReportAge;
  const current = !disconnected && outcome === 'complete' && recent;
  let status = 'Waiting for first scan';
  if (disconnected) status = 'Status connection unavailable';
  else if (outcome === 'retry') status = 'Provider unavailable · retry scheduled';
  else if (outcome === 'queued') status = 'Checking provider';
  else if (outcome === 'complete') status = recent ? 'Scan complete' : 'Last report is out of date';
  return { status, current };
}
