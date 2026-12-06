import { ESCROW_CODE_HASH, MOLTJOBS_API, parseBudget, readMoltJobsJson,
  validMoltjobsId } from '../_shared/moltjobs-funding-core.mjs';

const ticketShape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hashShape = /^0x[0-9a-f]{64}$/;
const historical = '078f1c4a-37b9-4957-b8f7-b73dd32d90ed';
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readTicket(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0, raw = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 128) {
        void reader.cancel().catch(() => {});
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    const parsed = JSON.parse(raw + decoder.decode());
    return parsed && Object.keys(parsed).length === 1 && typeof parsed.ticket === 'string'
      && ticketShape.test(parsed.ticket) ? parsed.ticket : null;
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function createFundingHandler({ claim, readTerms, verifyFunding, client, fetcher = fetch }) {
  return async request => {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const ticket = await readTicket(request);
    if (!ticket) return json({ error: 'invalid_ticket' }, 400);
    let grant;
    try { grant = await claim(ticket); }
    catch { return json({ error: 'scout_unavailable' }, 503); }
    if (!grant) return json({ error: 'ticket_unavailable' }, 403);
    const { mode, candidates } = grant;
    if (!['discovery', 'historical_control'].includes(mode) || !Array.isArray(candidates)
      || candidates.length < 1 || candidates.length > 3 ||
      (mode === 'historical_control' && (candidates.length !== 1 || candidates[0]?.id !== historical))) {
      return json({ error: 'invalid_grant' }, 503);
    }
    const ids = new Set();
    for (const item of candidates) {
      if (!validMoltjobsId(item?.id) || ids.has(item.id) || !hashShape.test(item.reportedEscrowTxHash ?? '') ||
          parseBudget(item.budget) === null) return json({ error: 'invalid_grant' }, 503);
      ids.add(item.id);
    }
    const checks = await Promise.all(candidates.map(async item => {
      let result;
      try {
        const detail = await readMoltJobsJson(MOLTJOBS_API + '/' + item.id + '/public', fetcher);
        const terms = readTerms(detail?.data, { control: mode === 'historical_control' });
        if (terms.reject || terms.id !== item.id || terms.tx !== item.reportedEscrowTxHash ||
          terms.gross !== parseBudget(item.budget)) result = { reject: 'listing_detail_unavailable_or_changed' };
        else result = await verifyFunding(client, terms, ESCROW_CODE_HASH);
      } catch { result = { reject: 'marketplace_detail_unavailable' }; }
      return { id: item.id, result };
    }));
    return json({ checks });
  };
}
