import { openSepolia, readDeployment } from './chain.mjs';
import { jobInput, scheme } from './http.mjs';

const origin = 'http://127.0.0.1:' + Number(process.env.PILOT_SEPOLIA_PORT || '8789');
const resource = origin + '/reconcile';
const get = await fetch(resource, { redirect: 'error', signal: AbortSignal.timeout(20000) });
if (get.status !== 402 || !get.headers.get('Payment-Required')) throw Error('Expected a payable Sepolia 402 from the pilot');
const challenge = JSON.parse(Buffer.from(get.headers.get('Payment-Required'), 'base64'));
const accepted = challenge.accepts?.[0];
const deployment = await readDeployment();
const chain = await openSepolia();
if (challenge.x402Version !== 2 || challenge.resource?.url !== resource || accepted?.network !== 'eip155:84532' ||
    accepted.scheme !== scheme || accepted.amount !== '200000' || accepted.payTo !== deployment.address ||
    accepted.extra.buyer !== chain.addresses.buyer) throw Error('Challenge is not from the configured Sepolia pilot');
const { consent, deposit, jobId } = await chain.signBuyer(deployment, accepted.extra.order, accepted.extra);
if (jobId !== accepted.extra.jobId) throw Error('Challenge job ID mismatch');
const signature = Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { consent, deposit } },
  (_, value) => typeof value === 'bigint' ? value.toString() : value)).toString('base64');
console.log('SANDBOX GET /reconcile 402', jobId);
for (;;) {
  const response = await fetch(resource, { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'Payment-Signature': signature },
    body: JSON.stringify(jobInput), signal: AbortSignal.timeout(145000) });
  const result = await response.json();
  console.log('SANDBOX POST /reconcile', response.status, JSON.stringify(result));
  if (response.status !== 202) {
    if (response.status !== 200 || result.environment !== 'SANDBOX' || !response.headers.has('Payment-Response')) process.exitCode = 1;
    break;
  }
  await new Promise(resolve => setTimeout(resolve, 12000));
}
