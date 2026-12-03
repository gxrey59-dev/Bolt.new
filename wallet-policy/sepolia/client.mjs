import { mkdir, open, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { openSepolia, readDeployment } from './chain.mjs';
import { jobInput, scheme } from './http.mjs';
import { pilotEndpoint } from './endpoint.mjs';
import { ASSET, NETWORK, rehearsalSettings } from './profile.mjs';

const { resource } = pilotEndpoint();
const manifestUrl = new URL('/manifest', resource).href;
const settings = rehearsalSettings();
const { clientState, profile } = settings;
const { outcome, measurement, stake, fee, feeFloor, feeBps } = profile;
const hash = value => typeof value === 'string' && /^0x[\da-f]{64}$/i.test(value);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
const retryUntil = Date.now() + 45 * 60_000;

async function checkManifest(deployment) {
  if (!measurement) return;
  // The optional staging HTTPS relay admits one request at a time.
  const manifestResponse = await fetch(manifestUrl, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
  if (manifestResponse.status !== 200) throw Error('Expected HTTP 200 from the Sepolia manifest');
  const manifest = await manifestResponse.json();
  if (manifest.environment !== 'SANDBOX' || manifest.network !== NETWORK || !equal(manifest.asset, ASSET) ||
      manifest.assetDecimals !== 6 || !equal(manifest.escrow, deployment.address) ||
      manifest.minimumStakeAtomic !== stake.toString() || manifest.feeFloorAtomic !== feeFloor.toString() ||
      manifest.feeBps !== feeBps || manifest.feeForPilotAtomic !== fee.toString() || manifest.rehearsalOutcome !== outcome ||
      manifest.maxJobs !== 1 || manifest.singleJob !== true || manifest.batchEntryPoint !== null) {
    throw Error('The confirmed Sepolia manifest does not match the configured profile');
  }
  const unsigned = await fetch(resource, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(jobInput), signal: AbortSignal.timeout(45_000) });
  const refused = await unsigned.json();
  if (unsigned.status !== 403 || unsigned.headers.has('Payment-Required') ||
      refused.reject !== 'payment_challenge_required' || refused.manifest !== manifestUrl ||
      !unsigned.headers.get('Link')?.includes(manifestUrl)) throw Error('Unsigned POST must discover the manifest without charging');
  console.log('SANDBOX GET /manifest 200', JSON.stringify(manifest));
  console.log('SANDBOX unsigned POST /reconcile 403', JSON.stringify({ manifest: manifestUrl, paymentRequiredHeader: false }));
}

async function signOrLoad(chain, deployment) {
  try {
    const info = await stat(clientState);
    if (!info.isFile() || (info.mode & 0o077)) throw Error('The private client journal must be mode 0600');
    const saved = JSON.parse(await readFile(clientState, 'utf8'));
    if (saved.resource !== resource || !hash(saved.jobId) || typeof saved.signature !== 'string' || saved.signature.length > 8192 ||
        (measurement && (saved.profile !== profile.name || saved.outcome !== outcome ||
          !equal(saved.escrow, deployment.address) || saved.requestKey !== 'rehearsal-' + saved.jobId))) {
      throw Error('Existing client journal is not for this Sepolia deployment and endpoint');
    }
    console.log('SANDBOX resuming exact signed request', saved.jobId);
    return saved;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const get = await fetch(resource, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
  if (get.status !== 402 || !get.headers.get('Payment-Required')) {
    throw Error('Expected a payable Sepolia 402 from the pilot; observed HTTP ' + get.status);
  }
  const challenge = JSON.parse(Buffer.from(get.headers.get('Payment-Required'), 'base64'));
  const accepted = challenge.accepts?.[0];
  if (challenge.x402Version !== 2 || challenge.resource?.url !== resource || accepted?.network !== NETWORK ||
      accepted.scheme !== scheme || accepted.amount !== stake.toString() || !equal(accepted.asset, ASSET) ||
      !equal(accepted.payTo, deployment.address) || !equal(accepted.extra?.buyer, chain.addresses.buyer) ||
      (measurement && (accepted.extra.rehearsalOutcome !== outcome || !accepted.extra.idempotencyKeyRequired))) {
    throw Error('Challenge is not from the configured Sepolia pilot');
  }
  const { consent, deposit, jobId } = await chain.signBuyer(deployment, accepted.extra.order, accepted.extra);
  if (jobId !== accepted.extra.jobId) throw Error('Challenge job ID mismatch');
  const signature = Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { consent, deposit } },
    (_, value) => typeof value === 'bigint' ? value.toString() : value)).toString('base64');
  const saved = { resource, jobId, signature, ...(measurement ? {
    profile: profile.name, outcome, escrow: deployment.address, requestKey: 'rehearsal-' + jobId,
  } : {}) };
  await writeFile(clientState, JSON.stringify(saved) + '\n', { mode: 0o600, flag: 'wx' });
  console.log('SANDBOX GET /reconcile 402', JSON.stringify({ resource, jobId, network: accepted.network, scheme, amountAtomic: accepted.amount,
    asset: accepted.asset, payTo: accepted.payTo, paymentRequiredHeader: true }));
  return saved;
}

const post = saved => fetch(resource, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(80_000),
  headers: { 'Content-Type': 'application/json', 'Payment-Signature': saved.signature,
    ...(measurement ? { 'Idempotency-Key': saved.requestKey } : {}) },
  body: JSON.stringify(jobInput),
});

async function submitAndVerify(saved, deployment) {
  while (Date.now() < retryUntil) {
    let response;
    try { response = await post(saved); }
    catch (error) {
      if (!['TypeError', 'TimeoutError', 'AbortError'].includes(error.name)) throw error;
      console.log('SANDBOX POST transport pending; retrying the same signed request');
      await wait(12_000);
      continue;
    }
    if ([429, 502, 503, 504, 524].includes(response.status)) {
      await response.body?.cancel();
      console.log('SANDBOX POST temporary status', response.status, '- retrying the same signed request');
      await wait(12_000);
      continue;
    }
    const result = await response.json();
    console.log('SANDBOX POST /reconcile', response.status, JSON.stringify(result));
    if (response.status === 202) { await wait(12_000); continue; }
    if (response.status !== (outcome === 'refund' ? 422 : 200) || result.environment !== 'SANDBOX' ||
        result.jobId !== saved.jobId || !response.headers.has('Payment-Response')) {
      throw Error('The Sepolia payment did not complete with the expected outcome');
    }
    if (measurement) {
      const paymentResponse = JSON.parse(Buffer.from(response.headers.get('Payment-Response'), 'base64'));
      const refund = outcome === 'refund';
      const amounts = result.ledger?.postings?.map(row => row.amountAtomic).join(',');
      if (!hash(result.fundingTransaction) || !hash(result.transaction) || result.fundingTransaction === result.transaction ||
          !equal(result.deploymentTransaction, deployment.deploymentTx) || result.outcome !== outcome ||
          result.status !== (refund ? 'refunded' : 'settled') || result.escrowBalanceAtomic !== '0' ||
          result.deploymentGas?.txHash !== result.deploymentTransaction || result.gas?.funding?.txHash !== result.fundingTransaction ||
          result.gas?.settlement?.txHash !== result.transaction || result.ledger?.externalRevenueAtomic !== '0' ||
          amounts !== (refund ? '-' + stake + ',' + stake : '-' + stake + ',' + (stake - fee) + ',' + fee) ||
          paymentResponse.network !== NETWORK || paymentResponse.transaction !== result.transaction || paymentResponse.success !== !refund) {
        throw Error('Sepolia final response does not prove the configured payment, gas and zero escrow balance');
      }
    }
    return result;
  }
  throw Error('Sepolia completion deadline reached. Resume with the same private request journal.');
}

async function replayAndVerify(saved, chain, completed) {
  if (!measurement) return;
  const nonce = () => chain.publicClient.getTransactionCount({ address: chain.addresses.relayer, blockTag: 'pending' });
  const before = await nonce();
  const replay = await post(saved);
  const result = await replay.json();
  const after = await nonce();
  if (replay.status !== 409 || replay.headers.has('Payment-Response') || result.reject !== 'duplicate_payment' ||
      result.jobId !== saved.jobId || result.fundingTransaction !== completed.fundingTransaction ||
      result.settlementTransaction !== completed.transaction || before !== after) {
    throw Error('Sepolia replay did not reject the exact authorization and idempotency key without a new transaction');
  }
  console.log('SANDBOX identical replay POST /reconcile 409', JSON.stringify({ ...result, relayerPendingNonceBefore: before, relayerPendingNonceAfter: after }));
  const closed = await fetch(resource, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
  if (closed.status !== 403 || closed.headers.has('Payment-Required')) throw Error('Consumed Sepolia pilot accepted another challenge');
  console.log('SANDBOX GET /reconcile after close 403', JSON.stringify({ jobId: saved.jobId, paymentRequiredHeader: false }));
}

await mkdir(dirname(clientState), { recursive: true, mode: 0o700 });
// A crash is recoverable by removing only the stale lock after checking no client is still running.
const lockPath = clientState + '.lock';
const lock = await open(lockPath, 'wx', 0o600);
try {
  const deployment = await readDeployment(settings.manifestPath);
  const chain = await openSepolia({ settings });
  await chain.verifyDeployment(deployment);
  await checkManifest(deployment);
  const saved = await signOrLoad(chain, deployment);
  const completed = await submitAndVerify(saved, deployment);
  await replayAndVerify(saved, chain, completed);
} catch (error) {
  const message = String(error.shortMessage ?? error.message).split('\n')[0].replace(/https?:\/\/[^\s'",)]+/g, '[URL]');
  console.error('SANDBOX pilot client: ' + message);
  process.exitCode = 1;
} finally {
  await lock.close();
  await unlink(lockPath);
}
