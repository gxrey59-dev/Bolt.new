import { open, readFile, stat, writeFile } from 'node:fs/promises';
import { ASSET, openSepolia, readDeployment } from './chain.mjs';
import { jobInput, scheme } from './http.mjs';
import { pilotEndpoint } from './endpoint.mjs';

const { resource } = pilotEndpoint();
const clientState = process.env.PILOT_SEPOLIA_CLIENT_STATE || '/tmp/rise-sepolia-private/client.json';
const wait = (delay) => new Promise((resolve) => setTimeout(resolve, delay));
const createdAt = Date.now();
const retryUntil = createdAt + 45 * 60_000;

async function signOrLoad() {
  try {
    const info = await stat(clientState);
    if (!info.isFile() || (info.mode & 0o077)) throw Error('The private client journal must be mode 0600');
    const saved = JSON.parse(await readFile(clientState, 'utf8'));
    if (saved.resource !== resource || !/^0x[\da-f]{64}$/i.test(saved.jobId) ||
        typeof saved.signature !== 'string' || saved.signature.length > 8192) throw Error('Existing client journal is not for this Sepolia endpoint');
    console.log('SANDBOX resuming exact signed request', saved.jobId);
    return saved;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const get = await fetch(resource, { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (get.status !== 402 || !get.headers.get('Payment-Required')) throw Error('Expected a payable Sepolia 402 from the pilot; observed HTTP ' + get.status);
  const challenge = JSON.parse(Buffer.from(get.headers.get('Payment-Required'), 'base64'));
  const accepted = challenge.accepts?.[0];
  const deployment = await readDeployment();
  const chain = await openSepolia();
  if (challenge.x402Version !== 2 || challenge.resource?.url !== resource || accepted?.network !== 'eip155:84532' ||
      accepted.scheme !== scheme || accepted.amount !== '200000' || accepted.asset?.toLowerCase() !== ASSET.toLowerCase() ||
      accepted.payTo !== deployment.address || accepted.extra?.buyer !== chain.addresses.buyer) {
    throw Error('Challenge is not from the configured Sepolia pilot');
  }
  const { consent, deposit, jobId } = await chain.signBuyer(deployment, accepted.extra.order, accepted.extra);
  if (jobId !== accepted.extra.jobId) throw Error('Challenge job ID mismatch');
  const signature = Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { consent, deposit } },
    (_, value) => typeof value === 'bigint' ? value.toString() : value)).toString('base64');
  const saved = { resource, jobId, signature };
  await writeFile(clientState, JSON.stringify(saved) + '\n', { mode: 0o600, flag: 'wx' });
  console.log('SANDBOX GET /reconcile 402', JSON.stringify({ resource, jobId, network: accepted.network, scheme, amountAtomic: accepted.amount,
    asset: accepted.asset, payTo: accepted.payTo, paymentRequiredHeader: true }));
  return saved;
}

async function submitAndVerify(signature) {
  while (Date.now() < retryUntil) {
    let response;
    try {
      response = await fetch(resource, { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'Payment-Signature': signature },
        body: JSON.stringify(jobInput), signal: AbortSignal.timeout(80000) });
    } catch (error) {
      if (!['TypeError', 'TimeoutError', 'AbortError'].includes(error.name)) throw error;
      console.log('SANDBOX POST transport pending; retrying the same signed request');
      await wait(12000);
      continue;
    }
    if ([429, 502, 503, 504, 524].includes(response.status)) {
      await response.body?.cancel();
      console.log('SANDBOX POST temporary status', response.status, '- retrying the same signed request');
      await wait(12000);
      continue;
    }
    const result = await response.json();
    console.log('SANDBOX POST /reconcile', response.status, JSON.stringify(result));
    if (response.status === 202) { await wait(12000); continue; }
    if (response.status !== 200 || result.environment !== 'SANDBOX' || !response.headers.has('Payment-Response')) {
      throw Error('The Sepolia payment did not complete');
    }
    return;
  }
  throw Error('Sepolia completion deadline reached. Resume with the same private request journal.');
}

// A crash is recoverable by removing only the stale lock after checking no client is still running.
const lockPath = clientState + '.lock';
const lock = await open(lockPath, 'wx', 0o600);
try {
  const saved = await signOrLoad();
  await submitAndVerify(saved.signature);
} finally {
  await lock.close();
  const { unlink } = await import('node:fs/promises');
  await unlink(lockPath);
}
