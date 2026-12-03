import { readFile, stat } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pilotEndpoint } from './endpoint.mjs';

if (!process.env.PILOT_SEPOLIA_PUBLIC_ORIGIN) throw Error('PILOT_SEPOLIA_PUBLIC_ORIGIN is required for the relay agent');
const { origin, port } = pilotEndpoint();
const loopback = `http://127.0.0.1:${port}/reconcile`;
const tokenPath = process.env.PILOT_SEPOLIA_RELAY_TOKEN_FILE || '/tmp/rise-sepolia-private/relay-token';
const tokenMode = await stat(tokenPath);
if (!tokenMode.isFile() || (tokenMode.mode & 0o077) || tokenMode.size > 65) throw Error('Use a private mode-0600 relay token file');
const token = (await readFile(tokenPath, 'utf8')).trim();
if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Use a 32-byte random hexadecimal relay token');

const deliverableHeaders = ['content-type', 'cache-control', 'payment-required', 'payment-response', 'retry-after', 'allow'];
const direct = new Agent({ keepAlive: true });
const runUntil = Date.now() + 45 * 60 * 1000;
const closed = id => ({ id, status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify({ environment: 'SANDBOX', reject: 'local_runner_unavailable' }) });
const endpoint = (path, body) => fetch(origin + '/__agent/' + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
  headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const localRequest = (method, headers, body) => new Promise((resolve, reject) => {
  const outgoing = request(loopback, { method, headers, agent: direct, signal: AbortSignal.timeout(17000) }, async incoming => {
    try {
      const parts = [];
      let bytes = 0;
      for await (const chunk of incoming) {
        bytes += chunk.length;
        if (bytes > 32768) throw Error('Oversized local response');
        parts.push(chunk);
      }
      const responseHeaders = Object.fromEntries(deliverableHeaders.filter(name => typeof incoming.headers[name] === 'string').map(name => [name, incoming.headers[name]]));
      resolve({ status: incoming.statusCode, body: Buffer.concat(parts).toString('utf8'), headers: responseHeaders });
    } catch (error) { reject(error); }
  }).on('error', reject);
  outgoing.end(body);
});

async function runLocal(job) {
  if (typeof job.id !== 'string' || !/^[a-f0-9-]{36}$/.test(job.id) || !['GET', 'POST'].includes(job.method)) throw Error('Invalid relay request');
  try {
    const headers = {};
    if (job.method === 'POST') {
      const type = job.headers?.['content-type'];
      const signature = job.headers?.['payment-signature'];
      if (typeof job.body !== 'string' || Buffer.byteLength(job.body, 'utf8') > 4096 || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(type ?? '') ||
          (signature !== undefined && !/^[A-Za-z0-9+/=]{1,8192}$/.test(signature))) throw Error('Invalid forwarded POST');
      headers['content-type'] = type;
      if (signature !== undefined) headers['payment-signature'] = signature;
    }
    return { id: job.id, ...await localRequest(job.method, headers, job.method === 'POST' ? job.body : undefined) };
  } catch { return closed(job.id); }
}

let connected = false;
// One local worker, one relay request outstanding. No signatures or details are logged.
while (Date.now() < runUntil) {
  try {
    const queued = await endpoint('poll');
    if (queued.status === 404) throw Error('Relay configuration rejected');
    if (queued.status !== 200 && queued.status !== 204) throw Error('Relay not accepting requests');
    if (!connected) { console.log('SANDBOX HTTPS bridge connected for /reconcile'); connected = true; }
    if (queued.status === 200) {
      const result = await runLocal(await queued.json());
      const reply = await endpoint('reply', result);
      if (!reply.ok) throw Error('Relay response expired');
    }
  } catch {
    if (connected) { console.error('SANDBOX HTTPS bridge disconnected'); connected = false; }
    await delay(1700);
  }
  await delay(650);
}
direct.destroy();
console.log('SANDBOX HTTPS bridge stopped at its 45-minute run limit');
