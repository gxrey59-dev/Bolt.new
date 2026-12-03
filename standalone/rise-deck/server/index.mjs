import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { appendFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { actions } from './actions.mjs';
import { blocked, createAdapters, isObject, mockEnabled, requirements, upstream } from './adapters.mjs';

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function headers(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'");
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function identical(a, b) {
  const hash = input => createHash('sha256').update(input).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function sameOrigin(request) {
  const site = request.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  if (!request.headers.origin || site === 'same-origin') return true;
  try { return new URL(request.headers.origin).host === request.headers.host; } catch { return false; }
}

async function readInput(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw Error('Use application/json.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65_536) throw Error('Request body too large.');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!isObject(data) || typeof data.action !== 'string' || !actions.has(data.action) ||
      (data.input !== undefined && !isObject(data.input))) throw Error('Invalid action or input.');
  return { action: data.action, input: data.input ?? {}, override: data.override === true, confirmationToken: data.confirmationToken };
}

export function createDeckServer({ env = process.env, dist = resolve('dist'), adapters = createAdapters(env), fetchGateway = upstream } = {}) {
  const simulation = mockEnabled(env);
  const configuredAuth = !!env.DECK_USER && !!env.DECK_PASSWORD;
  const audit = [];
  const tokens = new Map();
  const streams = new Set();
  let snapshotRequest;

  const authorized = req => configuredAuth && typeof req.headers.authorization === 'string' &&
    identical(req.headers.authorization, 'Basic ' + Buffer.from(env.DECK_USER + ':' + env.DECK_PASSWORD).toString('base64'));

  async function auditOverride(record) {
    const line = JSON.stringify(record);
    if (env.DECK_AUDIT_FILE) await appendFile(env.DECK_AUDIT_FILE, line + '\n', { flag: 'a', mode: 0o600 });
    else console.info(line);
    audit.unshift(record);
    if (audit.length > 500) audit.pop();
  }

  const operatorRead = path => fetchGateway(env.DECK_API_URL, env.DECK_API_TOKEN, path);
  async function readSnapshot() {
    if (simulation) return { available: true, reason: 'Simulation only. Financial fields are unavailable.', snapshot: {} };
    if ((await adapters.operator.status()).state !== 'READY') {
      return { available: false, reason: 'Operator snapshot is unavailable.', snapshot: null };
    }
    try {
      const result = await operatorRead('/snapshot');
      if (result.confirmed !== true || !isObject(result.snapshot)) throw Error();
      return { available: true, snapshot: result.snapshot };
    } catch {
      return { available: false, reason: 'A confirmed operator snapshot could not be read.', snapshot: null };
    }
  }

  async function snapshot() {
    snapshotRequest ??= readSnapshot().finally(() => { snapshotRequest = undefined; });
    const state = await snapshotRequest;
    if (!audit.length) return state;
    // TODO: An operator deployment should ingest DECK_AUDIT_FILE into its durable incident history.
    return { ...state, snapshot: {
      ...state.snapshot,
      runbook: {
        ...state.snapshot?.runbook,
        audit: audit.slice(),
      },
    } };
  }

  async function mutation(request, response, path, isOperator) {
    if (!sameOrigin(request)) return json(response, 403, blocked('Cross-origin command rejected.'));
    if (!isOperator && !simulation) return json(response, 403, blocked('Configure DECK_USER and DECK_PASSWORD to enable operator actions.'));
    let submitted;
    try { submitted = await readInput(request); } catch { return json(response, 400, blocked('Invalid action or JSON input.')); }
    const { action, input, override, confirmationToken } = submitted;
    const definition = actions.get(action);
    const reason = typeof input.overrideReason === 'string' ? input.overrideReason.trim() : '';
    const digest = createHash('sha256').update(JSON.stringify({ action, input, override })).digest('hex');
    let requestId = randomUUID();

    if (path.endsWith('/confirm')) {
      if (!definition.destructive || !override || !reason || reason.length > 240) {
        return json(response, 400, blocked('Confirmation requires an override reason of 1–240 characters.'));
      }
      for (const [key, pending] of tokens) if (pending.expires <= Date.now()) tokens.delete(key);
      if (tokens.size >= 1_000) return json(response, 429, blocked('Confirmation capacity reached. Try again shortly.'));
      const token = randomUUID();
      tokens.set(token, { expires: Date.now() + 60_000, digest, requestId });
      return json(response, 200, { ok: true, confirmationToken: token });
    }

    if (definition.destructive) {
      const pending = tokens.get(confirmationToken);
      if (!pending || pending.expires <= Date.now() || !identical(pending.digest, digest) || !override ||
          !reason || reason.length > 240) return json(response, 409, blocked('A valid second confirmation is required.'));
      tokens.delete(confirmationToken);
      requestId = pending.requestId;
      try {
        await auditOverride({
          id: requestId, action, operator: isOperator ? env.DECK_USER : 'mock-operator', override: true,
          reason, time: new Date().toISOString(), mode: simulation ? 'MOCK' : 'LIVE', status: 'requested',
        });
      } catch {
        return json(response, 503, blocked('Command was blocked because the override audit could not be written.'));
      }
    } else if (override || confirmationToken !== undefined) {
      return json(response, 400, blocked('This action has no override.'));
    }

    const result = await adapters[definition.adapter][definition.method]({ action, input, override, requestId });
    return json(response, result.ok ? 200 : 503, result);
  }

  function eventStream(response, request) {
    if (streams.size >= 20) return json(response, 429, blocked('Realtime connection capacity reached.'));
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
    response.write('retry: 3000\n\n');
    const signal = AbortSignal.timeout(120_000);
    let previous = '';
    let lastWrite = Date.now();
    let interval;
    let busy = false;
    const close = () => {
      clearInterval(interval);
      streams.delete(response);
      if (!response.writableEnded) response.end();
    };
    const emit = async () => {
      if (busy || response.writableEnded || response.destroyed) return;
      busy = true;
      try {
        const next = JSON.stringify(await snapshot());
        if (response.writableEnded || response.destroyed) return;
        if (next !== previous) {
          previous = next;
          lastWrite = Date.now();
          if (!response.write('event: snapshot\ndata: ' + next + '\n\n')) close();
        } else if (Date.now() - lastWrite > 15_000) {
          lastWrite = Date.now();
          if (!response.write(': heartbeat\n\n')) close();
        }
      } finally { busy = false; }
    };
    response.on('close', close);
    response.on('error', close);
    signal.addEventListener('abort', close, { once: true });
    streams.add(response);
    interval = setInterval(() => void emit().catch(close), 1_500);
    void emit().catch(close);
  }

  async function serveFile(path, request, response) {
    let relative;
    try { relative = path === '/' ? 'index.html' : decodeURIComponent(path).slice(1); } catch { return json(response, 400, { error: 'Invalid path.' }); }
    if (relative.includes('\0') || relative.includes('\\')) return json(response, 400, { error: 'Invalid path.' });
    const filename = resolve(dist, relative);
    if (!filename.startsWith(resolve(dist) + sep)) return json(response, 404, { error: 'Not found.' });
    const entry = await stat(filename).catch(() => null);
    if (!entry?.isFile()) return json(response, 404, { error: 'Not found.' });
    response.setHeader('Content-Type', mime[extname(filename)] ?? 'application/octet-stream');
    response.setHeader('Content-Length', String(entry.size));
    if (relative.startsWith('assets/')) response.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
    if (request.method === 'HEAD') return response.end();
    createReadStream(filename).on('error', () => response.destroy()).pipe(response);
  }

  const server = createServer({ maxHeaderSize: 16_384 }, async (request, response) => {
    headers(response);
    try {
      const path = new URL(request.url, 'http://localhost').pathname;
      const isOperator = authorized(request);
      if (path === '/health' && request.method === 'GET') return json(response, 200, { ok: true });
      if (path === '/env.js' && request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        return response.end('window.__ENV__ = Object.freeze(' + JSON.stringify({ MOCK: simulation }) + ');\n');
      }
      if (path === '/.well-known/agent.json' && request.method === 'GET') {
        if (simulation) return json(response, 404, { error: 'No live contract is published in MOCK mode.' });
        if (!env.PUBLISHER_URL || !env.PUBLISHER_KEY) return await serveFile(path, request, response);
        // Publisher must expose a public-only, schema-validated document through the dedicated read endpoint.
        const result = await fetchGateway(env.PUBLISHER_URL, env.PUBLISHER_KEY, '/.well-known/agent.json');
        if (!isObject(result) || typeof result.name !== 'string' || !['string', 'number'].includes(typeof result.schemaVersion)) {
          return json(response, 502, { error: 'Invalid public agent contract.' });
        }
        return json(response, 200, result);
      }
      if (configuredAuth && !isOperator) {
        response.setHeader('WWW-Authenticate', 'Basic realm="RISE DECK", charset="UTF-8"');
        return json(response, 401, { error: 'Operator authentication required.' });
      }
      if (path === '/api/status' && request.method === 'GET') {
        const states = await Promise.all(Object.entries(adapters).map(async ([id, adapter]) => {
          const missing = requirements[id].filter(key => !env[key]?.trim());
          const gated = !simulation && !isOperator;
          const entry = gated
            ? { state: missing.length ? 'NOT_CONNECTED' : 'UNAVAILABLE', missing, detail: missing.length ? 'Runtime configuration required.' : 'Operator authentication required.' }
            : await adapter.status();
          return [id, entry];
        }));
        return json(response, 200, { mock: simulation, adapters: Object.fromEntries(states) });
      }
      if (path === '/api/snapshot' && request.method === 'GET') {
        return json(response, 200, isOperator || simulation ? await snapshot() : {
          available: false, reason: 'Operator snapshot is unavailable.', snapshot: null,
        });
      }
      if (path === '/api/stream' && request.method === 'GET') {
        if (!isOperator && !simulation) return json(response, 503, { error: 'Operator stream is unavailable.' });
        return eventStream(response, request);
      }
      if ((path === '/api/action' || path === '/api/action/confirm') && request.method === 'POST') {
        return await mutation(request, response, path, isOperator);
      }
      if (path.startsWith('/api/')) return json(response, 404, { error: 'Not found.' });
      if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: 'Method not allowed.' });
      return await serveFile(path, request, response);
    } catch {
      if (response.headersSent) response.destroy();
      else json(response, 502, { error: 'The requested upstream service is unavailable.' });
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 80);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PORT must be an integer from 1 through 65535.');
  createDeckServer().listen(port, '0.0.0.0', () => console.info('RISE DECK listening on port ' + port));
}
