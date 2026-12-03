const REQUEST_BYTES = 4096;
const RESPONSE_BYTES = 32768;
const TTL_MS = 27000;
const ALIVE_MS = 12000;
const SIGNATURE = /^[A-Za-z0-9+/=]{1,8192}$/;
const TOKEN = /^[a-f0-9]{64}$/;
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
export const RELAY_PROTOCOL_HEADER = 'x-rise-relay-protocol';
export const RESPONSE_HEADERS = ['content-type', 'cache-control', 'payment-required', 'payment-response', 'retry-after', 'allow', 'link'];
const SANDBOX = 'SANDBOX';

const json = (value, status = 200, headers = {}) => Response.json(value, { status, headers: { 'cache-control': 'no-store', ...headers } });
const fail = (reason, status = 503, headers) => json({ environment: SANDBOX, reject: reason }, status, headers);

export function methodsForPath(path) {
  if (path === '/reconcile') return ['GET', 'POST'];
  if (path === '/manifest') return ['GET'];
  return [];
}

async function limitedText(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let value = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return value + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > limit) { void reader.cancel(); throw Error('size'); }
      value += decoder.decode(chunk.value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}

async function auth(headers, expected) {
  if (!TOKEN.test(expected ?? '')) return false;
  const input = /^Bearer ([a-f0-9]{64})$/.exec(headers.get('authorization') ?? '');
  if (!input) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input[1])));
  const actual = Array.from(bytes, v => v.toString(16).padStart(2, '0')).join('');
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return difference === 0;
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.origin !== env.PILOT_RELAY_ORIGIN || url.search || url.hash) return fail('not_found', 404);
      const methods = methodsForPath(url.pathname);
      if (methods.length) {
        if (!methods.includes(request.method)) return fail('method_not_allowed', 405, { allow: methods.join(', ') });
        const signature = request.headers.get('payment-signature');
        if (signature !== null && (request.method !== 'POST' || !SIGNATURE.test(signature))) return fail('invalid_payment_header', 400);
        const key = request.headers.get('idempotency-key');
        if (key !== null && (request.method !== 'POST' || !IDEMPOTENCY_KEY.test(key))) return fail('invalid_idempotency_key', 400);
        const contentType = request.headers.get('content-type');
        if (request.method === 'POST' && !/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType ?? '')) return fail('unsupported_media_type', 415);
        let body;
        try { body = request.method === 'POST' ? await limitedText(request, REQUEST_BYTES) : null; }
        catch { return fail('invalid_request_body', 400); }
        const headers = {};
        if (signature !== null) headers['payment-signature'] = signature;
        if (key !== null) headers['idempotency-key'] = key;
        if (request.method === 'POST') headers['content-type'] = contentType;
        const relay = env.PILOT_RELAY.get(env.PILOT_RELAY.idFromName('sepolia-only'));
        return await relay.fetch('https://relay.internal/public', {
          method: 'POST',
          body: JSON.stringify({ method: request.method, ...(url.pathname === '/manifest' ? { path: '/manifest' } : {}), headers, body }),
        });
      }
      if (!['/__agent/poll', '/__agent/reply'].includes(url.pathname) || request.method !== 'POST' ||
          !await auth(request.headers, env.PILOT_RELAY_TOKEN_HASH)) {
        return fail('not_found', 404);
      }
      const relay = env.PILOT_RELAY.get(env.PILOT_RELAY.idFromName('sepolia-only'));
      if (url.pathname.endsWith('/poll')) {
        const headers = request.headers.get(RELAY_PROTOCOL_HEADER) === '2' ? { [RELAY_PROTOCOL_HEADER]: '2' } : {};
        return await relay.fetch('https://relay.internal/poll', { method: 'POST', headers });
      }
      let body;
      try { body = await limitedText(request, RESPONSE_BYTES * 2); }
      catch { return fail('invalid_reply', 400); }
      return await relay.fetch('https://relay.internal/reply', { method: 'POST', body });
    } catch { return fail('relay_unavailable'); }
  },
};

// The object is namespaced by this Worker. Payment data is held only in memory
// for an active request, never written to Durable Object storage or logs.
export class RehearsalRelay {
  lastPoll = 0;
  lastExtendedPoll = 0;
  job = null;

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/poll') {
      this.lastPoll = Date.now();
      const extended = request.headers.get(RELAY_PROTOCOL_HEADER) === '2';
      if (extended) this.lastExtendedPoll = this.lastPoll;
      const job = this.job;
      if (!job || job.claimed || job.expires <= this.lastPoll || (job.extended && !extended)) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
      job.claimed = true;
      return json({ id: job.id, ...job.request });
    }
    if (pathname === '/public') {
      const value = await request.json();
      // A legacy bridge would route a manifest to /reconcile or drop the payment key.
      const extended = value.path === '/manifest' || value.headers?.['idempotency-key'] !== undefined;
      if (Date.now() - (extended ? this.lastExtendedPoll : this.lastPoll) > ALIVE_MS) return fail('local_runner_unavailable');
      if (this.job) return fail('relay_busy', 503, { 'retry-after': '2' });
      return new Promise(resolve => {
        const id = crypto.randomUUID();
        const timeout = setTimeout(() => {
          if (this.job?.id !== id) return;
          this.job = null;
          resolve(fail('local_runner_timeout'));
        }, TTL_MS);
        this.job = { request: value, id, timeout, resolve, expires: Date.now() + TTL_MS, claimed: false, extended };
      });
    }
    if (pathname === '/reply') {
      const value = await request.json();
      const job = this.job;
      if (!job?.claimed || value.id !== job.id || job.expires <= Date.now()) return fail('request_not_pending', 409);
      const { status, body, headers } = value;
      if (!Number.isInteger(status) || status < 200 || status > 599 || typeof body !== 'string' || new TextEncoder().encode(body).length > RESPONSE_BYTES ||
          !headers || Array.isArray(headers) || typeof headers !== 'object') return fail('invalid_reply', 400);
      const selected = new Headers({ 'cache-control': 'no-store' });
      for (const name of RESPONSE_HEADERS) if (typeof headers[name] === 'string' && headers[name].length <= 8192) selected.set(name, headers[name]);
      const response = new Response([204, 205, 304].includes(status) ? null : body, { status, headers: selected });
      clearTimeout(job.timeout);
      this.job = null;
      job.resolve(response);
      return json({ ok: true });
    }
    return fail('not_found', 404);
  }
}
