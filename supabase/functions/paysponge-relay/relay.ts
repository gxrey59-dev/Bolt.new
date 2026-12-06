export const PROVIDER = 'https://api.wallet.paysponge.com/mcp';
const REQUEST_LIMIT = 1024;
const RESPONSE_LIMIT = 64 * 1024;
const PROVIDER_TIMEOUT = 6000;
const BODY_TIMEOUT = 2500;
const CHAINS = new Set(['all', 'base', 'ethereum', 'arbitrum-one', 'polygon', 'monad', 'solana', 'tempo']);
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
const record = (data: unknown): data is Record<string, unknown> =>
  typeof data === 'object' && data !== null && !Array.isArray(data);
type Auth = 'signed-out' | 'forbidden' | 'operator';
type Options = {
  authenticate: (token: string) => Promise<Auth>;
  configuration: () => Promise<{ url: unknown; token: unknown }>;
  fetch?: typeof fetch;
};

class PayloadTooLarge extends Error {}
class BodyTimeout extends Error {}

async function readText(input: Request | Response, limit: number, signal: AbortSignal): Promise<string> {
  const len = input.headers.get('content-length');
  if (len !== null && (!/^\d+$/.test(len) || Number(len) > limit)) throw new PayloadTooLarge();
  if (!input.body) throw new SyntaxError('Missing body');
  signal.throwIfAborted();
  const reader = input.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let readBytes = 0;
  let complete = false;
  let abort: (() => void) | undefined;
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(new BodyTimeout());
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    let text = '';
    while (true) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (chunk.done) {
        complete = true;
        return text + decoder.decode();
      }
      readBytes += chunk.value.length;
      if (readBytes > limit) throw new PayloadTooLarge();
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function tryBalanceResult(raw: string, eventStream: boolean): Record<string, unknown> | null {
  const messages = eventStream ? raw.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/)
    .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [raw];
  for (const message of messages) {
    const parsed: unknown = JSON.parse(message);
    if (!record(parsed) || parsed.jsonrpc !== '2.0' || parsed.id !== 1) continue;
    if (parsed.error !== undefined || !record(parsed.result) || parsed.result.isError === true) return null;
    if (!Array.isArray(parsed.result.content) && !record(parsed.result.structuredContent)) return null;
    return parsed.result;
  }
  return null;
}

export function createRelay(options: Options) {
  const requestProvider = options.fetch ?? fetch;
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'GET' && req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
    const token = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.~-]{32,3600})$/i)?.[1];
    if (!token) return reply({ error: 'Operator sign-in required' }, 401);
    let auth: Auth;
    try { auth = await options.authenticate(token); }
    catch { return reply({ error: 'Wallet relay unavailable' }, 503); }
    if (auth === 'signed-out') return reply({ error: 'Operator sign-in required' }, 401);
    if (auth !== 'operator') return reply({ error: 'Operator access required' }, 403);

    let chain = 'all';
    if (req.method === 'POST') {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') ?? '')) {
        return reply({ error: 'Use application/json' }, 415);
      }
      let body: unknown;
      try {
        body = JSON.parse(await readText(req, REQUEST_LIMIT, AbortSignal.timeout(BODY_TIMEOUT)));
      } catch (error) {
        if (error instanceof PayloadTooLarge) return reply({ error: 'Request body too large' }, 413);
        if (error instanceof BodyTimeout) return reply({ error: 'Request body timed out' }, 408);
        return reply({ error: 'Invalid request' }, 400);
      }
      if (!record(body)) return reply({ error: 'Invalid request' }, 400);
      if (body.tool !== 'get_balance') return reply({ error: 'Only the read-only get_balance tool is available' }, 403);
      if (Object.keys(body).some(key => key !== 'tool' && key !== 'args')) {
        return reply({ error: 'Invalid request' }, 400);
      }
      if (body.args !== undefined) {
        if (!record(body.args) || Object.keys(body.args).some(key => key !== 'chain')) {
          return reply({ error: 'Only a chain argument is accepted' }, 400);
        }
        if (body.args.chain !== undefined) {
          if (typeof body.args.chain !== 'string' || !CHAINS.has(body.args.chain)) {
            return reply({ error: 'Unsupported chain' }, 400);
          }
          chain = body.args.chain;
        }
      }
    }

    try {
      const cfg = await options.configuration();
      if (cfg.url !== PROVIDER || typeof cfg.token !== 'string' ||
        !/^[A-Za-z0-9_.~+/=-]{1,4096}$/.test(cfg.token)) {
        return reply({ error: 'Wallet connection is not configured' }, 503);
      }
      const signal = AbortSignal.timeout(PROVIDER_TIMEOUT);
      const providerHeaders = (session: string | null) => ({
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${cfg.token}`,
        ...(session ? { 'mcp-session-id': session } : {}),
      });
      const handshake = await requestProvider(PROVIDER, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: providerHeaders(null),
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'initialize',
          params: {
            protocolVersion: '2025-03-26', capabilities: {},
            clientInfo: { name: 'rise-vault-relay', version: '1.0.0' },
          },
        }),
      });
      if (!handshake.ok) {
        void handshake.body?.cancel().catch(() => {});
        return reply({ error: 'Wallet balance unavailable' }, 502);
      }
      const session = handshake.headers.get('mcp-session-id');
      void handshake.body?.cancel().catch(() => {});
      const res = await requestProvider(PROVIDER, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: providerHeaders(session),
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'get_balance', arguments: { chain } },
        }),
      });
      if (!res.ok) {
        void res.body?.cancel().catch(() => {});
        return reply({ error: 'Wallet balance unavailable' }, 502);
      }
      const mime = res.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (mime !== 'application/json' && mime !== 'text/event-stream') {
        void res.body?.cancel().catch(() => {});
        return reply({ error: 'Wallet balance unavailable' }, 502);
      }
      const result = tryBalanceResult(await readText(res, RESPONSE_LIMIT, signal), mime === 'text/event-stream');
      return result ? reply(result) : reply({ error: 'Wallet balance unavailable' }, 502);
    } catch {
      return reply({ error: 'Wallet relay unavailable' }, 503);
    }
  };
}
