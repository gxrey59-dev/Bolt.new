import { publicReputation } from '../../../supabase/functions/_shared/publicReputation.ts';
import type { PowerId, PowerResult } from './types.ts';

export const publicPowerLabels: Record<PowerId, string> = {
  sense: 'Read the public receipt count',
  trace: 'Trace published receipt coverage',
  shield: 'Check the admission gate',
  focus: 'Read the minimum job stake',
  route: 'Locate published service routes',
  link: 'Compare the two public feeds',
  restore: 'Check available read paths',
  adapt: 'Find a responsive source',
  charge: 'Measure gross receipt volume',
  phase: 'Separate new and repeat wallets',
};
const manifestLabel = 'Public merchant manifest';
const receiptLabel = 'Public merchant reputation';
const usdcAddress = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function amount(value: bigint) {
  return (value / 1_000_000n).toString() + '.' + (value % 1_000_000n).toString().padStart(6, '0');
}

function readManifest(raw: unknown) {
  const data = object(raw), job = object(data.verifiedJobs), links = object(data.links);
  if (job.version !== 'rise-verified-job/v1' || job.chainId !== 8453 || job.assetDecimals !== 6 ||
    typeof job.asset !== 'string' || job.asset.toLowerCase() !== usdcAddress ||
    (job.admission !== 'closed' && job.admission !== 'open') ||
    typeof job.minimumStakeAtomic !== 'string' || !/^\d{1,30}$/.test(job.minimumStakeAtomic)) return null;
  const routes = ['reputation', 'discovery'].filter(key => {
    try {
      const url = new URL(String(links[key]));
      return url.protocol === 'https:' && url.pathname.endsWith('/functions/v1/agent-merchant/' + key);
    } catch { return false; }
  });
  return { admission: job.admission, stake: BigInt(job.minimumStakeAtomic), routes };
}

function readReceipts(raw: unknown) {
  const data = object(raw);
  if (data.scope !== 'all_recorded_verified_merchant_receipts' || data.network !== 'eip155:8453' ||
      data.asset !== 'USDC' || data.assetDecimals !== 6) return null;
  try { return publicReputation(data); } catch { return null; }
}

type Endpoint = 'manifest' | 'reputation';
export async function evaluatePublicRead(id: PowerId, read: (endpoint: Endpoint) => Promise<unknown>, clock = Date.now): Promise<PowerResult> {
  const needsManifest = ['shield', 'focus', 'route', 'link', 'restore', 'adapt'].includes(id);
  const needsReceipts = ['sense', 'trace', 'charge', 'phase', 'link', 'restore', 'adapt'].includes(id);
  const get = async (name: Endpoint) => { try { return await read(name); } catch { return null; } };
  const [manifest, receipts] = await Promise.all([
    needsManifest ? get('manifest').then(readManifest) : null,
    needsReceipts ? get('reputation').then(readReceipts) : null,
  ]);
  const sources = [...(manifest ? [manifestLabel] : []), ...(receipts ? [receiptLabel] : [])];
  const observedAt = new Date(clock()).toISOString();
  const result = (signal: number, summary: string, details: string[] = []): PowerResult => ({
    id, state: 'verified', signal: Math.min(1_000_000, signal), observedAt, sources, summary, details,
  });
  if (manifest) {
    if (id === 'shield') return result(Number(manifest.admission === 'open'), 'Job admission is ' + manifest.admission + '.');
    if (id === 'focus') return result(Number(manifest.stake % 1_000_001n), 'Published minimum stake is ' + amount(manifest.stake) + ' USDC.');
    if (id === 'route' && manifest.routes.length) return result(manifest.routes.length, 'Found ' + manifest.routes.length + ' advertised read routes.', manifest.routes);
  }
  if (receipts) {
    const { verifiedCalls, uniqueBuyerWallets, repeatBuyerWallets, grossUsdcAtomic } = receipts;
    if (id === 'sense') return result(verifiedCalls, verifiedCalls + ' receipts in the published aggregate.');
    if (id === 'trace') return result(uniqueBuyerWallets, verifiedCalls + ' receipts across ' + uniqueBuyerWallets + ' buyer wallets.',
      ['This aggregate does not identify individual receipts or establish external sales.']);
    if (id === 'phase') return result(repeatBuyerWallets, (uniqueBuyerWallets - repeatBuyerWallets) + ' single-purchase wallets and ' + repeatBuyerWallets + ' repeat wallets.');
    if (id === 'charge') return result(Number(BigInt(grossUsdcAtomic) % 1_000_001n), amount(BigInt(grossUsdcAtomic)) + ' USDC in recorded gross receipts.',
      ['This total includes all recorded verified receipts.']);
  }
  if (id === 'link' && manifest && receipts) return result(2, 'Both feeds report the same network and asset.', ['Base mainnet', 'USDC · 6 decimals']);
  if (id === 'restore' && sources.length) return result(sources.length, sources.length + ' of 2 public read paths answered.',
    [manifest ? 'Manifest available' : 'Manifest unavailable', receipts ? 'Reputation available' : 'Reputation unavailable']);
  if (id === 'adapt' && sources.length) return result(manifest ? 1 : 2, 'Selected the ' + (manifest ? 'manifest' : 'reputation feed') + ' for this read.',
    ['The manifest is preferred when both feeds answer.']);
  return { id, state: 'unavailable', signal: null, observedAt: null, sources, summary: 'Required public evidence is unavailable.', details: [] };
}

export async function runPublicPowerSet(ids: readonly PowerId[]): Promise<PowerResult[]> {
  const base = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/agent-merchant/';
  const signal = AbortSignal.timeout(8_000);
  // One read of each endpoint per activation gives every member the same projection.
  const reads = new Map<Endpoint, Promise<unknown>>();
  function get(endpoint: Endpoint) {
    const existing = reads.get(endpoint);
    if (existing) return existing;
    const pending = fetch(base + endpoint, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal })
      .then(response => response.ok ? response.json() : null);
    reads.set(endpoint, pending);
    return pending;
  }
  return Promise.all(ids.map(id => evaluatePublicRead(id, get)));
}

export async function runPublicPower(id: PowerId): Promise<PowerResult> {
  const [result] = await runPublicPowerSet([id]);
  return result;
}
