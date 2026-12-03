import discoveryCard from '../../../public/.well-known/agent.json' with { type: 'json' };
import { NETWORK, publicReputation } from '../_shared/publicReputation.ts';
export { NETWORK };
export const ASSET = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const PAY_TO = '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098';
export const AMOUNT = '10000';
export const TERMS = Object.freeze({ scheme: 'exact', network: NETWORK, amount: AMOUNT,
  asset: ASSET, payTo: PAY_TO, maxTimeoutSeconds: 300,
  extra: { name: 'USD Coin', version: '2', assetTransferMethod: 'eip3009' } });
const address = /^0x[0-9a-f]{40}$/i;
const hash = /^0x[0-9a-f]{64}$/i;
const lower = (value: unknown) => typeof value === 'string' ? value.toLowerCase() : '';
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Payment-Signature',
  'Access-Control-Expose-Headers': 'Payment-Required, Payment-Response, Retry-After',
  'Cache-Control': 'no-store',
};
function encode(value: unknown) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));
}
function reply(value: unknown, status = 200, extra = {}) {
  return Response.json(value, { status, headers: { ...headers, ...extra } });
}
type Row = [string, string];
const identifier = /^[A-Za-z0-9_.:-]{1,80}$/;
const cents = /^-?(?:0|[1-9][0-9]{0,14})$/;
function rows(data: unknown): Row[] {
  if (!Array.isArray(data) || data.length > 100) throw Error('Each list must contain at most 100 rows.');
  const ids = new Set<string>();
  return data.map((entry: unknown): Row => {
    const row = entry && typeof entry === 'object' ? entry as Record<string, unknown> : null;
    if (!row || typeof row.id !== 'string' || !identifier.test(row.id) ||
        typeof row.amountMinor !== 'string' || !cents.test(row.amountMinor) || ids.has(row.id)) {
      throw Error('Each list needs unique entry IDs and integer-string amountMinor values.');
    }
    ids.add(row.id);
    return [row.id, BigInt(row.amountMinor).toString()];
  }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}
export function reconcile(body: unknown) {
  if (!body || typeof body !== 'object' || !('expected' in body) || !('actual' in body)) throw Error('Supply expected and actual arrays.');
  const expected = rows(body.expected), actual = rows(body.actual);
  if (!expected.length && !actual.length) throw Error('At least one row is required.');
  const e = new Map(expected), a = new Map(actual);
  const entries = [...new Set([...e.keys(), ...a.keys()])].sort().map(id => {
    const expectedMinor = e.get(id) ?? null, actualMinor = a.get(id) ?? null;
    return { id, expectedMinor, actualMinor, status: expectedMinor === null ? 'unexpected' :
      actualMinor === null ? 'missing' : expectedMinor === actualMinor ? 'matched' : 'different' };
  });
  const total = (list: Row[]) => list.reduce((sum, [, amount]) => sum + BigInt(amount), 0n);
  return { input: { expected, actual }, report: { version: 1, entries, expectedCount: expected.length, actualCount: actual.length,
    matchedCount: entries.filter(row => row.status === 'matched').length,
    actualMinusExpectedMinor: (total(actual) - total(expected)).toString() } };
}
type Receipt = { payer: string; nonce: string; digest: string; startBlock: string; transaction: string | null };
export type Payment = { payer: string; nonce: string; expires: number; raw: Record<string, unknown> };
interface HistoricalDirectBackend {
  verify(payload: Payment): Promise<boolean>;
  settle(payload: Payment): Promise<string | null>;
  head(): Promise<string>;
  claim(p: Payment, digest: string, start: string): Promise<boolean>;
}
export interface RecoveryBackend {
  confirm(tx: string, p: Payment): Promise<boolean>;
  find(p: Payment, start: string): Promise<string | null>;
  load(p: Payment): Promise<Receipt | null>;
  finish(p: Payment, tx: string): Promise<void>;
  publicStats?(): Promise<unknown>;
}
export type Backend = RecoveryBackend & HistoricalDirectBackend;
const pilotScheme = 'rise-escrow-eip3009-v1';
const challengeStates = {
  closed: { challengeState: 'admission_closed', nextAction: 'wait_for_admission' },
  fault: { challengeState: 'challenge_unavailable', nextAction: 'page_operator' },
} as const;
const concentrationTiers = [
  { minSettledJobs: 1, maxSettledJobs: 10, buyerMaxShareBps: 10_000 },
  { minSettledJobs: 11, maxSettledJobs: 50, buyerMaxShareBps: 8_000 },
  { minSettledJobs: 51, maxSettledJobs: 200, buyerMaxShareBps: 5_000 },
  { minSettledJobs: 201, maxSettledJobs: null, buyerMaxShareBps: 2_000 },
] as const;
export const jobTerms = Object.freeze({
  version: 'rise-verified-job/v1', admission: 'closed', chainId: 8453, asset: ASSET,
  assetDecimals: 6, minimumStakeAtomic: '440000', feeBps: 250, feeFloorAtomic: '20000',
  starterProfile: {status: 'planned', tableLimitAtomic: '440000', rolling24hPerBuyerAtomic: '440000', minimumReserveAtomic: '8800000'},
  feeFormula: 'max(floor(stakeAtomic * feeBps / 10000), feeFloorAtomic)', feeTrigger: 'verified_settlement_only',
  strictPositiveMargin: true, costUpperBoundAtomic: null, escrowWallet: null,
  reserveMultiple: 20, buyerMaxShareBps: null, concentrationWindowSeconds: 2592000,
  concentrationLadder: {
    currentTier: null,
    verifiedSettledJobs: null,
    countBasis: 'lifetime_successful_settlements',
    countScope: 'escrow_contract',
    maxTrackedBuyerWallets: 256,
    tierSelection: 'next_settlement_ordinal',
    plannedFirstTier: concentrationTiers[0],
    tiers: concentrationTiers,
  },
  pilot: {
    admission: 'closed', maxBuyers: 1, maxJobs: 1, batchEntryPoint: null, scheme: pilotScheme,
    authorization: 'ReceiveWithAuthorization', standardExactCompatible: false,
    ...challengeStates.closed,
  },
  reason: 'wallet_controls_unavailable', paymentInstructions: null
});
function parsePayment(value: string, now: number): Payment {
  if (value.length > 7168) throw Error('payment too large');
  const p = JSON.parse(atob(value));
  const a = p?.accepted, auth = p?.payload?.authorization;
  if (p?.x402Version !== 2 || a?.scheme !== TERMS.scheme || a?.network !== NETWORK ||
      a?.amount !== AMOUNT || lower(a?.asset) !== lower(ASSET) || lower(a?.payTo) !== lower(PAY_TO) ||
      !auth || !address.test(lower(auth.from)) || lower(auth.to) !== lower(PAY_TO) || auth.value !== AMOUNT ||
      !hash.test(lower(auth.nonce)) || !/^0x(?:[0-9a-f]{2}){64,2048}$/i.test(p.payload.signature ?? '') ||
      !/^\d{1,12}$/.test(auth.validAfter) || !/^\d{1,12}$/.test(auth.validBefore) ||
      Number(auth.validBefore) <= Number(auth.validAfter) || Number(auth.validBefore) > now + 330) throw Error('invalid authorization');
  return { payer: lower(auth.from), nonce: lower(auth.nonce), expires: Number(auth.validBefore), raw: p };
}
async function readJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw Error('Missing JSON body.');
  const decoder = new TextDecoder();
  let bytes = 0, value = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 32768) { void reader.cancel(); throw Error('Body exceeds 32 KiB.'); }
      value += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } finally { reader.releaseLock(); }
}
async function fingerprint(input: unknown, signature: unknown) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([input, signature])));
  return Array.from(new Uint8Array(b), n => n.toString(16).padStart(2, '0')).join('');
}
export function createMerchant(backend: RecoveryBackend | Backend, base: string, clock = () => Math.floor(Date.now() / 1000)) {
  const direct = 'settle' in backend ? backend : null;
  const recoveryPolicy = {
    status: 'receipt_recovery_only',
    admission: jobTerms.admission,
    reason: jobTerms.reason,
    terms: base + '/manifest',
    challenge: base + '/reconcile',
    challengeMethod: 'GET',
    ...challengeStates.closed,
    scheme: pilotScheme,
    paymentInstructions: null,
    instruction: 'Retry only an existing paid request with the original body and authorization.',
  };
  const closed = () => reply({ reject: jobTerms.reason, ...recoveryPolicy }, 403);
  const resource = { url: `${base}/reconcile`, description: 'Reconcile two sets of transaction amounts by ID. One paid call.', mimeType: 'application/json' };
  const challenge = (error = 'Payment required') => {
    if (!direct) return closed();
    const required = { x402Version: 2, error, resource, accepts: [TERMS] };
    return reply(required, 402, { 'Payment-Required': encode(required), Link: `<${base}/manifest>; rel="service-desc"` });
  };
  const pending = () => reply({ status: 'payment_pending', instruction: 'Retry the exact same request and PAYMENT-SIGNATURE. Do not sign a new payment.' }, 202, { 'Retry-After': '3' });
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname.replace(/\/$/, '');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (path.endsWith('/agent-merchant/discovery')) {
      if (req.method !== 'GET') return reply({ error: 'Use GET' }, 405, { Allow: 'GET, OPTIONS' });
      return reply(discoveryCard);
    }
    if (path.endsWith('/agent-merchant/reputation')) {
      if (req.method !== 'GET') return reply({ error: 'Use GET' }, 405, { Allow: 'GET, OPTIONS' });
      try {
        const stats = publicReputation(await backend.publicStats?.());
        return reply(stats, 200, { 'Cache-Control': 'public, max-age=60' });
      } catch {
        return reply({ error: 'Verified merchant statistics are unavailable' }, 503, { 'Retry-After': '10' });
      }
    }
    if (req.method === 'GET' && (path.endsWith('/agent-merchant') || path.endsWith('/agent-merchant/manifest'))) {
      if (!direct) return reply({name: 'RISE Agent Merchant', verifiedJobs: jobTerms,
        links: {reputation: base + '/reputation', discovery: base + '/discovery'},
        legacy: {status: 'receipt_recovery_only', method: 'POST', url: base + '/reconcile',
          instruction: recoveryPolicy.instruction}});
      return reply({ name: 'RISE Agent Merchant', protocol: 'x402', x402Version: 2, resource, method: 'POST',
        links: { discovery: base + '/discovery', reputation: `${base}/reputation` },
        price: { display: '0.01 USDC', ...TERMS }, limit: { rowsPerList: 100, bodyBytes: 32768 },
        inputExample: { expected: [{ id: 'order-1', amountMinor: '1250' }], actual: [{ id: 'order-1', amountMinor: '1249' }] },
        agentInstructions: 'POST JSON, sign the HTTP 402 terms, then retry with PAYMENT-SIGNATURE. Use one unit/currency for both lists.' });
    }
    if (!path.endsWith('/agent-merchant/reconcile')) return reply({ error: 'Not found' }, 404);
    if (!direct && req.method === 'GET') return reply(recoveryPolicy);
    if (req.method !== 'POST') return direct
      ? reply({ error: 'Use POST' }, 405, { Allow: 'POST, OPTIONS' })
      : reply({ error: 'Use GET for status or POST for receipt recovery' }, 405, { Allow: 'GET, POST, OPTIONS' });
    const sig = req.headers.get('Payment-Signature');
    // Discovery works without a body. No funds are submitted before validation and report generation.
    if (!sig) return challenge();
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type') ?? '')) return reply({ error: 'Use application/json.' }, 415);
    let payment: Payment, data: ReturnType<typeof reconcile>;
    try { payment = parsePayment(sig, clock()); } catch { return challenge('Invalid payment authorization'); }
    try { data = reconcile(await readJson(req)); } catch (e) { return reply({ error: e instanceof SyntaxError ? 'Invalid JSON.' : (e as Error).message }, 400); }
    let claimed = false;
    try {
      const signature = (payment.raw.payload as { signature: string }).signature.toLowerCase();
      const digest = await fingerprint(data.input, signature);
      const deliver = (transaction: string) => reply(data.report, 200, { 'Payment-Response': encode({ success: true, network: NETWORK, transaction, payer: payment.payer }) });
      const prior = await backend.load(payment);
      if (prior) {
        if (prior.digest !== digest) return reply({ error: 'This authorization belongs to a different request.' }, 409);
        if (prior.transaction) return deliver(prior.transaction);
        const recovered = await backend.find(payment, prior.startBlock);
        if (recovered && await backend.confirm(recovered, payment)) {
          await backend.finish(payment, recovered);
          return deliver(recovered);
        }
        return pending();
      }
      if (!direct) return closed();
      if (payment.expires <= clock()) return challenge('Payment authorization expired');
      if (!await direct.verify(payment)) return challenge('Payment could not be verified');
      const start = await direct.head();
      if (!await direct.claim(payment, digest, start)) return pending();
      claimed = true;
      const tx = await direct.settle(payment);
      if (!tx || !hash.test(tx) || !await backend.confirm(tx, payment)) return pending();
      await backend.finish(payment, tx.toLowerCase());
      return deliver(tx.toLowerCase());
    } catch {
      return claimed ? pending() : reply({
        error: 'Payment service unavailable. Retry with the same authorization.',
        ...challengeStates.fault,
        replacementAuthorizationSafe: false,
      }, 503);
    }
  };
}
