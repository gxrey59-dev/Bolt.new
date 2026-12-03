import { createHash, randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyPilotGas } from '../pilot-gas.mjs';
import { pilotEndpoint } from './endpoint.mjs';

export const scheme = 'rise-escrow-eip3009-v1';
export const jobInput = { expected: [{ id: 'sandbox-invoice', amountMinor: '200' }], actual: [{ id: 'sandbox-invoice', amountMinor: '200' }] };
const report = { matched: 1, missing: 0, unexpected: 0, actualMinusExpectedMinor: '0' };
const digest = value => '0x' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
const terms = digest(jobInput);
const executionHash = digest({ input: jobInput, report });
const encoded = data => Buffer.from(JSON.stringify(data)).toString('base64');
const record = data => ({ environment: 'SANDBOX', ...data });
const hash = value => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const address = value => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
function json(body, status = 200, headers = {}) {
  return Response.json(record(body), { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readBody(req) {
  const bytes = new Uint8Array(4096);
  const reader = req.body?.getReader();
  if (!reader) throw Error('Missing job body');
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.length > bytes.length) { await reader.cancel(); throw Error('Job body too large'); }
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
}

export async function fileJournal(path) {
  let state;
  try { state = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; state = {}; }
  return {
    get: () => state,
    async write(next) {
      const pending = path + '.pending';
      await writeFile(pending, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      await rename(pending, path);
      state = next;
    },
  };
}

export function createPilotHandler({ chain, manifest, journal, resource, measure }) {
  if (!address(manifest.address) || !address(chain.addresses.seller) || !address(chain.addresses.buyer)) throw Error('Pilot deployment missing');
  if (!measure) measure = (input) => verifyPilotGas({ ...input, network: 'sepolia' }, (method, params) => chain.publicClient.request({ method, params }));
  let active = false;

  function accepts(offer) {
    return {
      scheme, network: 'eip155:84532', asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      payTo: manifest.address, amount: '200000', maxTimeoutSeconds: 300,
      extra: { name: 'USDC', version: '2', authorization: 'ReceiveWithAuthorization', buyer: chain.addresses.buyer,
        order: offer.order, jobId: offer.jobId, validAfter: offer.validAfter, validBefore: offer.validBefore },
    };
  }

  async function offerResponse() {
    const state = journal.get();
    if (state.receipt) return json({ admission: 'closed', challengeState: 'admission_closed', jobId: state.offer.jobId }, 403);
    const current = await chain.inspect(manifest);
    if (!current.allowed) return json({ admission: 'closed', challengeState: 'admission_closed', reason: current.reason }, 403);
    const now = BigInt(current.now);
    let offer = state.offer;
    if (!offer || BigInt(offer.validBefore) <= now || BigInt(offer.order.sequence) !== BigInt(current.sequence)) {
      const deadline = BigInt(current.costExpires);
      if (deadline <= now + 60n) return json({ challengeState: 'admission_closed', reason: 'quote_requires_renewal' }, 403);
      const order = { seller: chain.addresses.seller, terms, deadline: deadline.toString(),
        sequence: String(current.sequence), nonce: '0x' + randomBytes(32).toString('hex') };
      const end = now + 300n < deadline ? now + 300n : deadline;
      offer = { order, jobId: await chain.jobId(manifest, order), validAfter: (now - 1n).toString(), validBefore: end.toString() };
      await journal.write({ offer });
    }
    const challenge = { x402Version: 2, resource: { url: resource, description: 'SANDBOX reconciliation pilot', mimeType: 'application/json' },
      accepts: [accepts(offer)] };
    return json(challenge, 402, { 'Payment-Required': encoded(challenge) });
  }

  function finalResponse(state) {
    const { receipt, settlementTx } = state;
    return json({ jobId: receipt.jobId, report, transaction: settlementTx, signedReceipt: receipt.payment.verifierSignature, ledger: state.ledger, gas: receipt.gas }, 200,
      { 'Payment-Response': encoded({ success: true, network: receipt.network, transaction: settlementTx, payer: receipt.buyer, environment: 'SANDBOX' }) });
  }
  function pending(state) {
    return json({ status: 'awaiting_chain_finality', fundingTx: state.fundingTx, settlementTx: state.settlementTx }, 202, { 'Retry-After': '12' });
  }

  async function submit(req) {
    let state = journal.get();
    if (!state.offer) return offerResponse();
    let work, signed;
    try {
      work = await readBody(req);
      const raw = req.headers.get('Payment-Signature');
      if (!raw || raw.length > 8192) throw Error('Missing payment signature');
      signed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
      if (digest(work) !== terms || signed.x402Version !== 2 ||
          digest(signed.accepted) !== digest(accepts(state.offer)) ||
          !/^0x[\da-f]{130}$/i.test(signed.payload?.consent) ||
          !hash(signed.payload?.deposit?.r) || !hash(signed.payload?.deposit?.s) ||
          signed.payload.deposit.validAfter !== state.offer.validAfter || signed.payload.deposit.validBefore !== state.offer.validBefore ||
          ![27, 28].includes(signed.payload.deposit.v)) throw Error('Payment does not match challenge');
    } catch { return json({ reject: 'invalid_payment_or_work' }, 400); }
    const authorization = digest(signed.payload);
    if (state.authorization && state.authorization !== authorization) return json({ reject: 'pilot_request_already_bound' }, 409);
    if (state.receipt) return finalResponse(state);
    if (!state.fundingTx) {
      const current = await chain.inspect(manifest);
      if (!current.allowed) return json({ reject: current.reason, challengeState: 'admission_closed' }, 403);
      if (BigInt(current.now) >= BigInt(state.offer.validBefore)) return json({ reject: 'authorization_expired' }, 409);
      const fundingTx = await chain.fund(manifest, state.offer.order, signed.payload.consent, signed.payload.deposit);
      state = { ...state, authorization, fundingTx };
      await journal.write(state);
    }
    if (!await chain.included(state.fundingTx)) return pending(state);
    if (!state.settlementTx) {
      const settled = await chain.settle(manifest, state.offer.jobId, executionHash);
      state = { ...state, settlementTx: settled.hash, reportSignature: settled.report };
      await journal.write(state);
    }
    const [funded, settled] = await Promise.all([chain.receipt(state.fundingTx), chain.receipt(state.settlementTx)]);
    if (!funded || !settled) return pending(state);
    const receipt = await measure({ escrow: manifest.address, runtimeHash: manifest.runtimeHash, jobId: state.offer.jobId,
      fundingTx: state.fundingTx, settlementTx: state.settlementTx });
    if (receipt.environment !== 'SANDBOX' || receipt.payment.verifierSignature !== state.reportSignature.toLowerCase() ||
        receipt.payment.executionHash !== executionHash) throw Error('Finalized receipt does not match the submitted report');
    const ledger = record({ classification: 'internal_proof', asset: 'TEST_USDC',
      postings: [{ account: 'buyer', amountAtomic: '-200000' }, { account: 'seller', amountAtomic: receipt.payment.sellerPayoutAtomic },
        { account: 'treasury', amountAtomic: receipt.payment.treasuryFeeAtomic }], externalRevenueAtomic: '0',
      fundingTransaction: state.fundingTx, settlementTransaction: state.settlementTx });
    state = { ...state, receipt, ledger };
    await journal.write(state);
    return finalResponse(state);
  }

  return async req => {
    if (new URL(req.url).pathname !== '/reconcile') return json({ reject: 'not_found' }, 404);
    if (!['GET','POST'].includes(req.method)) return json({ reject: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
    if (active) return pending(journal.get());
    active = true;
    try { return req.method === 'GET' ? await offerResponse() : await submit(req); }
    catch {
      // Upstream wallet/RPC errors can contain request payloads or credentials.
      console.error('SANDBOX pilot: request failed; inspect the private journal');
      return json({ challengeState: 'challenge_unavailable', nextAction: 'inspect_sandbox_journal' }, 503);
    } finally { active = false; }
  };
}

async function serve({ port, origin, resource }) {
  const { openSepolia, readDeployment } = await import('./chain.mjs');
  const directory = process.env.PILOT_SEPOLIA_DIR || '/tmp/rise-sepolia-private';
  const chain = await openSepolia();
  const manifest = await readDeployment();
  await chain.verifyDeployment(manifest);
  const journal = await fileJournal(join(directory, 'journal.json'));
  const handler = createPilotHandler({ chain, manifest, journal, resource });
  createServer(async (incoming, outgoing) => {
    const target = incoming.url;
    let request;
    if (target?.startsWith('/') && !target.startsWith('//') && !target.includes('\\')) {
      try {
        request = new Request(origin + target, {
          method: incoming.method, headers: incoming.headers,
          ...(incoming.method === 'POST' ? { body: incoming, duplex: 'half' } : {}),
        });
      } catch { /* An unsupported method or invalid request must not escape the HTTP boundary. */ }
    }
    const response = request ? await handler(request) : json({ reject: 'invalid_request' }, 400);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  }).listen(port, '127.0.0.1', () => console.log('SANDBOX: ' + resource));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const endpoint = pilotEndpoint();
  try { await serve(endpoint); }
  catch {
    console.error('SANDBOX pilot startup failed; check the private deployment state and RPC');
    process.exitCode = 1;
  }
}
