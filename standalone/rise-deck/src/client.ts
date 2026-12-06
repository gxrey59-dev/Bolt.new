import type { AdapterId, Snapshot, StatusMap } from './types';

declare global {
  interface Window { __ENV__?: { MOCK?: boolean | string } }
}
export const runtimeMock = () => [true, 'true'].includes(window.__ENV__?.MOCK ?? false);
export const requirements: Record<AdapterId, string[]> = {
  base: ['BASE_RPC', 'SETTLER_KEY'],
  stripe: ['STRIPE_KEY'],
  music: ['MUSIC_API_URL', 'MUSIC_API_KEY'],
  nft: ['BASE_RPC', 'MARKETPLACE_API_URL', 'MARKETPLACE_API_KEY'],
  publisher: ['PUBLISHER_URL', 'PUBLISHER_KEY'],
  operator: ['DECK_API_URL', 'DECK_API_TOKEN', 'DECK_USER', 'DECK_PASSWORD']
};
export const initialStatuses = (mock: boolean): StatusMap => Object.fromEntries(
  Object.entries(requirements).map(([id, missing]) => [id, mock
    ? { state: 'MOCK', missing: [], detail: 'Runtime mock mode. No provider calls.' }
    : { state: 'NOT_CONNECTED', missing, detail: 'A same-origin operator gateway is required.' }])
);

export async function api<T>(path: string, input?: object): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(8000),
    ...(input === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
    })
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Operator gateway unavailable');
  }
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Operator gateway rejected the request');
  return body;
}

export function readSnapshot(packet: { available?: boolean; snapshot?: Snapshot | null }): Snapshot | null {
  return packet?.available === true && packet.snapshot && typeof packet.snapshot === 'object' &&
    !Array.isArray(packet.snapshot) ? packet.snapshot : null;
}

export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const csvCell = (value: unknown) => {
  let literal = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^\s*[=+\-@]/.test(literal)) literal = "'" + literal;
  return '"' + literal.replace(/"/g, '""') + '"';
};

export function exportScorecard(snapshot: Snapshot | null) {
  if (!snapshot) throw new Error('No confirmed scorecard available');
  const section = snapshot.runbook as { scorecard?: unknown; metrics?: unknown } | undefined;
  const scorecard = section?.scorecard ?? section?.metrics;
  if (!scorecard || typeof scorecard !== 'object' || Array.isArray(scorecard) || Object.keys(scorecard).length === 0) {
    throw new Error('No confirmed scorecard available');
  }
  const rows = Object.entries(scorecard).map(([name, value]) => [csvCell(name), csvCell(value)].join(','));
  download('rise-scorecard.csv', ['Metric,Value', ...rows].join('\r\n'), 'text/csv;charset=utf-8');
}
