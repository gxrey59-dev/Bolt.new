import { pathToFileURL } from 'node:url';
import * as viem from 'viem';
import { BASE_RPC, ESCROW_CODE_HASH, MOLTJOBS_API, createMoltjobsFunding, readMoltJobsJson,
  validMoltjobsId } from '../supabase/functions/_shared/moltjobs-funding-core.mjs';

export { ESCROW, USDC } from '../supabase/functions/_shared/moltjobs-funding-core.mjs';
export const { jobWord, readTerms, verifyFunding } = createMoltjobsFunding(viem);
const { createPublicClient, http } = viem;

async function main([arg, id, ...rest]) {
  if ((arg !== undefined && (arg !== '--control' || !validMoltjobsId(id))) || rest.length) throw new Error('Invalid arguments');
  const client = createPublicClient({ transport: http(BASE_RPC, { retryCount: 0, timeout: 12000 }) });
  const codeHash = ESCROW_CODE_HASH;
  if (arg === '--control') {
    const { data } = await readMoltJobsJson(MOLTJOBS_API + '/' + id + '/public');
    const terms = data?.id === id ? readTerms(data, { control: true }) : { reject: 'wrong_listing' };
    console.log(JSON.stringify({ mode: 'read_only_control', eligibleForWork: false,
      funding: terms.reject ? terms : await verifyFunding(client, terms, codeHash) }));
    return;
  }
  const { data, meta } = await readMoltJobsJson(MOLTJOBS_API + '?status=OPEN&limit=100');
  if (!Array.isArray(data) || data.length > 100 || typeof meta?.hasMore !== 'boolean') throw new Error('Unexpected marketplace feed');
  const dispositions = {};
  const proofs = [];
  const termsPage = data.map(item => readTerms(item));
  const counts = new Map();
  for (const terms of termsPage) {
    if (terms.reject) continue;
    for (const key of [terms.id, terms.jobId, terms.tx]) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const terms of termsPage) {
    let result = terms;
    if (!terms.reject) {
      if ([terms.id, terms.jobId, terms.tx].some(key => counts.get(key) > 1)) result = { reject: 'duplicate_listing_or_escrow' };
      else if (proofs.length >= 5) result = { reject: 'proof_budget_reached' };
      else {
        const detail = await readMoltJobsJson(MOLTJOBS_API + '/' + terms.id + '/public').catch(() => null);
        const refreshed = readTerms(detail?.data);
        if (refreshed.reject || refreshed.id !== terms.id || refreshed.jobId !== terms.jobId || refreshed.tx !== terms.tx || refreshed.gross !== terms.gross) {
          result = { reject: 'listing_detail_unavailable_or_changed' };
        } else result = await verifyFunding(client, terms, codeHash);
        proofs.push(result);
      }
    }
    const key = result.reject ?? (result.lockedUnassigned ? 'funding_verified' : 'not_available_in_escrow');
    dispositions[key] = (dispositions[key] ?? 0) + 1;
  }
  console.log(JSON.stringify({ mode: 'read_only', checked: data.length, partial: meta.hasMore, dispositions, proofs, submissions: 0 }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(process.argv.slice(2)); }
  catch { console.error('MoltJobs preflight unavailable. No work or payment action attempted.'); process.exitCode = 1; }
}
