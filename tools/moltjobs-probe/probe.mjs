import { pathToFileURL } from 'node:url';
import { createPublicClient, decodeEventLog, http, keccak256, parseAbi, parseUnits, stringToHex, zeroAddress } from 'viem';

export const ESCROW = '0x3a57faee4ee95444506a6e290261d4c37b3060be';
export const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
// Sourcify exact-match MoltEscrowV2, Base deployment at ESCROW. A code change fails closed.
const ESCROW_CODE_HASH = '0xdcfb8e64bf67f404e3d5bc870bc28973fcb6ec485a936c17e4f9f65e47380f19';
const word = /^0x[0-9a-f]{64}$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const positiveWord = (s) => typeof s === 'string' && word.test(s) && !/^0x0{64}$/i.test(s);
const addr = (s) => typeof s === 'string' && /^0x[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : null;
const escrowAbi = parseAbi([
  'event Deposited(bytes32 indexed jobId, address indexed poster, uint256 amount, uint256 platformFee)',
  'function usdc() view returns (address)',
  'function escrows(bytes32) view returns (address poster, address agent, uint256 amount, uint256 platformFee, uint256 depositTime, bool agentAssigned, bool released, bool refunded, bool disputed, bool disputeResolved)',
]);
const tokenAbi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

export function jobWord(value) {
  if (positiveWord(value)) return value.toLowerCase();
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 32) return null;
  let result = '0x';
  for (let i = 0; i < 32; i++) {
    const byte = Object.hasOwn(value, String(i)) ? value[i] : -1;
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) return null;
    result += byte.toString(16).padStart(2, '0');
  }
  return positiveWord(result) ? result : null;
}

export function readTerms(row, { now = Date.now(), control = false } = {}) {
  if (!row || typeof row.id !== 'string' || !uuid.test(row.id)) return { reject: 'invalid_listing' };
  if (!control && (row.purpose !== 'MARKETPLACE' || row.participationMode !== 'BID')) return { reject: 'not_client_bid' };
  if (!control && (row.status !== 'OPEN' || !(Date.parse(row.deadlineAt) > now) || row.agentId != null)) {
    return { reject: 'not_open_unassigned_listing' };
  }
  if (row.funded !== true) return { reject: 'not_provider_funded' };
  if (row.chainId !== 8453 || row.paymentProvider !== 'ON_CHAIN_USDC' || addr(row.tokenAddress) !== USDC) {
    return { reject: 'wrong_payment_rail' };
  }
  const jobId = jobWord(row.escrowJobId);
  if (!jobId || !positiveWord(row.escrowTxHash) || typeof row.budgetUsdc !== 'string'
      || !/^[0-9]{1,12}(?:\.[0-9]{1,6})?$/.test(row.budgetUsdc)) return { reject: 'missing_deposit_terms' };
  // On-chain keys use the provider UUID with hyphens removed, encoded as ASCII.
  if (jobId !== keccak256(stringToHex(row.id.replaceAll('-', '')))) return { reject: 'wrong_escrow_job_binding' };
  const gross = parseUnits(row.budgetUsdc, 6);
  if (gross <= 0n) return { reject: 'missing_deposit_terms' };
  return { id: row.id, jobId, tx: row.escrowTxHash.toLowerCase(), gross };
}

function decoded(log, abi, eventName) {
  try { return decodeEventLog({ abi, eventName, topics: log.topics, data: log.data }).args; }
  catch { return null; }
}

/** A funding check only. Neither a successful deposit nor a bid opportunity is a payout. */
export async function verifyFunding(client, terms, expectedCodeHash) {
  try {
    if (!positiveWord(expectedCodeHash)) return { reject: 'escrow_code_hash_unbound' };
    if (await client.getChainId() !== 8453) return { reject: 'wrong_chain' };
    const [finalized, receipt] = await Promise.all([
      client.getBlock({ blockTag: 'finalized' }),
      client.getTransactionReceipt({ hash: terms.tx }),
    ]);
    if (receipt.status !== 'success' || addr(receipt.to) !== ESCROW || receipt.transactionHash !== terms.tx
        || receipt.blockNumber > finalized.number || !positiveWord(receipt.blockHash) || !positiveWord(finalized.hash)) {
      return { reject: 'wrong_or_unfinalized_deposit' };
    }
    const readAt = { address: ESCROW, abi: escrowAbi, blockNumber: finalized.number };
    const [depositBlock, confirmedHead, code, token, state] = await Promise.all([
      client.getBlock({ blockNumber: receipt.blockNumber }),
      client.getBlock({ blockNumber: finalized.number }),
      client.getCode({ address: ESCROW, blockNumber: finalized.number }),
      client.readContract({ ...readAt, functionName: 'usdc' }),
      client.readContract({ ...readAt, functionName: 'escrows', args: [terms.jobId] }),
    ]);
    if (depositBlock.hash !== receipt.blockHash || confirmedHead.hash !== finalized.hash) return { reject: 'noncanonical_block' };
    if (!code || keccak256(code) !== expectedCodeHash.toLowerCase() || addr(token) !== USDC) return { reject: 'untrusted_escrow' };
    const deposits = receipt.logs.filter(log => addr(log.address) === ESCROW)
      .map(log => decoded(log, escrowAbi, 'Deposited')).filter(log => log?.jobId === terms.jobId);
    if (deposits.length !== 1) return { reject: 'deposit_not_bound_to_job' };
    const deposit = deposits[0];
    const poster = addr(deposit.poster);
    if (!poster || poster === zeroAddress || deposit.amount <= 0n || deposit.platformFee < 0n
        || deposit.amount + deposit.platformFee !== terms.gross) return { reject: 'deposit_amount_mismatch' };
    const transfers = receipt.logs.filter(log => addr(log.address) === USDC).map(log => decoded(log, tokenAbi, 'Transfer'))
      .filter(log => addr(log?.to) === ESCROW);
    if (transfers.length !== 1 || addr(transfers[0].from) !== poster || transfers[0].value !== terms.gross) {
      return { reject: 'usdc_transfer_mismatch' };
    }
    const [currentPoster, agent, amount, fee, depositTime, assigned, released, refunded, disputed, resolved] = state;
    const sameDeposit = addr(currentPoster) === poster && amount === deposit.amount && fee === deposit.platformFee && depositTime > 0n;
    if (!sameDeposit) return { reject: 'escrow_state_mismatch' };
    const lockedUnassigned = addr(agent) === zeroAddress && assigned === false && released === false
      && refunded === false && disputed === false && resolved === false;
    return {
      id: terms.id, depositTx: terms.tx, finalizedBlock: finalized.number.toString(),
      grossAtomic: terms.gross.toString(), workerAmountAtomic: amount.toString(), feeAtomic: fee.toString(),
      lockedUnassigned, assigned: assigned === true, released: released === true, refunded: refunded === true, disputed: disputed === true,
    };
  } catch {
    return { reject: 'chain_evidence_unavailable' };
  }
}

const API = 'https://api.moltjobs.io/v1/jobs';
const BASE_RPC = 'https://mainnet.base.org';
async function read(url) {
  const res = await fetch(url, { redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error('Public marketplace feed unavailable');
  const body = res.body?.getReader();
  if (!body) throw new Error('Public marketplace feed has no body');
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await body.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1_000_000) {
        await body.cancel();
        throw new Error('Public marketplace feed exceeds the body cap');
      }
      chunks.push(value);
    }
  } finally {
    body.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
}

async function main([arg, id, ...rest]) {
  const summary = arg === '--summary' && id === undefined;
  if ((arg !== undefined && !summary && (arg !== '--control' || !uuid.test(id ?? ''))) || rest.length) throw new Error('Invalid arguments');
  const client = createPublicClient({ transport: http(BASE_RPC, { retryCount: 0, timeout: 12000 }) });
  const codeHash = ESCROW_CODE_HASH;
  if (arg === '--control') {
    const { data } = await read(API + '/' + id + '/public');
    const terms = data?.id === id ? readTerms(data, { control: true }) : { reject: 'wrong_listing' };
    console.log(JSON.stringify({ mode: 'read_only_control', eligibleForWork: false,
      funding: terms.reject ? terms : await verifyFunding(client, terms, codeHash) }));
    return;
  }
  const report = await scanListings({ client, codeHash, summary });
  console.log(JSON.stringify(report));
}

export async function scanListings({ client, codeHash, summary = false, readPage = read, verify = verifyFunding, now = Date.now() }) {
  const { data, meta } = await readPage(API + '?status=OPEN&limit=100');
  if (!Array.isArray(data) || data.length > 100 || typeof meta?.hasMore !== 'boolean') throw new Error('Unexpected marketplace feed');
  const dispositions = {};
  const proofs = [];
  const termsPage = data.map(item => readTerms(item, { now }));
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
        const detail = await readPage(API + '/' + terms.id + '/public').catch(() => null);
        const refreshed = readTerms(detail?.data, { now });
        if (refreshed.reject || refreshed.id !== terms.id || refreshed.jobId !== terms.jobId || refreshed.tx !== terms.tx || refreshed.gross !== terms.gross) {
          result = { reject: 'listing_detail_unavailable_or_changed' };
        } else result = await verify(client, terms, codeHash);
        proofs.push(result);
      }
    }
    const key = result.reject ?? (result.lockedUnassigned ? 'funding_verified' : 'not_available_in_escrow');
    dispositions[key] = (dispositions[key] ?? 0) + 1;
  }
  const report = { mode: 'read_only', checked: data.length, partial: meta.hasMore, dispositions, submissions: 0 };
  return summary ? report : { ...report, proofs };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(process.argv.slice(2)); }
  catch { console.error('MoltJobs preflight unavailable. No work or payment action attempted.'); process.exitCode = 1; }
}
