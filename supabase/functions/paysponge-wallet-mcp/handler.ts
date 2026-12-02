/**
 * Stateless JSON-only Streamable HTTP MCP relay.
 * The deployment supplies caller authorization and one read-only provider function.
 */
export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
const LEGACY = '2025-03-26';
const MAX_BODY_BYTES = 8192;
const PROVIDER_TIMEOUT_MS = 5000;
const MAX_UINT256 = (1n << 256n) - 1n;

export type WalletBalance = {
  asset: 'USDC';
  chain: 'base';
  availableAtomic: string;
  decimals: 6;
};

export type McpRelayOptions = {
  authorize: (request: Request) => boolean | Promise<boolean>;
  getBalance: (signal: AbortSignal) => unknown | Promise<unknown>;
  allowedOrigins?: readonly string[];
  unauthorizedHeaders?: HeadersInit;
};

type Version = (typeof SUPPORTED_PROTOCOLS)[number];
type Id = string | number;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (o: object, name: string) => Object.prototype.hasOwnProperty.call(o, name);
const isVersion = (value: string): value is Version => SUPPORTED_PROTOCOLS.some(version => version === value);
const validId = (value: unknown): value is Id =>
  (typeof value === 'string' && value.length <= 128) || (typeof value === 'number' && Number.isSafeInteger(value));
const onlyKeys = (value: RecordValue, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
const isBaseParams = (value: unknown): value is RecordValue => record(value) && (!has(value, '_meta') || record(value._meta));
const inputSchema = { type: 'object', properties: {}, additionalProperties: false };
const annotations = { readOnlyHint: true, destructiveHint: false };
const statusSchema = {
  type: 'object', properties: { status: { const: 'ready' }, mode: { const: 'read-only' } },
  required: ['status', 'mode'], additionalProperties: false,
};
const balanceSchema = {
  type: 'object',
  properties: {
    asset: { const: 'USDC' }, chain: { const: 'base' }, decimals: { const: 6 },
    availableAtomic: { type: 'string', pattern: '^(0|[1-9][0-9]{0,77})$' },
  },
  required: ['asset', 'chain', 'availableAtomic', 'decimals'], additionalProperties: false,
};
const tools = [
  {
    name: 'wallet_status', title: 'Read-only relay status',
    description: 'Report whether this authenticated read-only relay is responding. Does not read the wallet provider.',
    inputSchema, outputSchema: statusSchema, annotations,
  },
  {
    name: 'wallet_balance', title: 'Base USDC balance',
    description: 'Read the configured wallet’s available Base USDC balance in atomic units. No transfers or signing.',
    inputSchema, outputSchema: balanceSchema, annotations,
  },
];

function secureHeaders(extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Vary', 'Origin, Accept, MCP-Protocol-Version');
  return headers;
}

function json(value: unknown, status = 200, extra?: HeadersInit) {
  return Response.json(value, { status, headers: secureHeaders(extra) });
}

function error(id: Id | null, code: number, message: string, status = 200) {
  return json({ jsonrpc: '2.0', id, error: { code, message } }, status);
}

function result(id: Id, value: unknown) {
  return json({ jsonrpc: '2.0', id, result: value });
}

function acceptsJson(accept: string | null) {
  if (accept === null) return true;
  return accept.split(',').some(part => {
    const [mime, ...params] = part.split(';');
    const quality = params.map(p => p.trim()).find(p => /^q\s*=/i.test(p));
    return ['application/json', 'application/*', '*/*'].includes(mime.trim().toLowerCase()) &&
      (quality === undefined || Number(quality.split('=')[1]) > 0);
  });
}

class BodyTooLarge extends Error {}
async function readJson(request: Request) {
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) throw new BodyTooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError('No JSON body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let raw = '';
  try {
    while (true) {
      const piece = await reader.read();
      if (piece.done) break;
      bytes += piece.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new BodyTooLarge();
      }
      raw += decoder.decode(piece.value, { stream: true });
    }
    raw += decoder.decode();
    return JSON.parse(raw);
  } finally {
    reader.releaseLock();
  }
}

function safeBalance(value: unknown): WalletBalance | null {
  if (!record(value)) return null;
  const { asset, chain, availableAtomic, decimals } = value;
  if (asset !== 'USDC' || chain !== 'base' || decimals !== 6 ||
      typeof availableAtomic !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(availableAtomic) ||
      BigInt(availableAtomic) > MAX_UINT256) return null;
  // Never serialize an upstream object or extra fields, even on the success path.
  return { asset, chain, availableAtomic, decimals };
}

async function boundedBalance(callback: McpRelayOptions['getBalance'], requestSignal: AbortSignal) {
  const timeout = new AbortController();
  const signal = AbortSignal.any([requestSignal, timeout.signal]);
  let handle: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const stop = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error('Balance request expired'));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    handle = setTimeout(() => timeout.abort(), PROVIDER_TIMEOUT_MS);
    const pending = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return callback(signal);
    });
    return safeBalance(await Promise.race([pending, stop]));
  } finally {
    clearTimeout(handle);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function toolResult(id: Id, version: Version, value: RecordValue) {
  const data = { content: [{ type: 'text', text: JSON.stringify(value) }] };
  return result(id, version === LEGACY ? data : { ...data, structuredContent: value });
}

/** An Origin header, when present, must match a deployment-owned explicit allowlist. */
export function createMcpHandler(options: McpRelayOptions) {
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin !== null && !allowedOrigins.has(origin)) return json({ error: 'Origin not allowed' }, 403);
    try {
      if ((await options.authorize(request)) !== true) {
        const headers = new Headers(options.unauthorizedHeaders);
        if (!headers.has('WWW-Authenticate')) headers.set('WWW-Authenticate', 'Bearer');
        return json({ error: 'Unauthorized' }, 401, headers);
      }
    } catch {
      return json({ error: 'Authorization unavailable' }, 503);
    }
    // No server event stream, session, callback endpoint, or stateful DELETE.
    if (request.method !== 'POST') return json({ error: 'Use POST for MCP' }, 405, { Allow: 'POST' });
    const statedVersion = request.headers.get('MCP-Protocol-Version');
    if (statedVersion !== null && !isVersion(statedVersion)) return json({ error: 'Unsupported MCP protocol version' }, 400);
    const version: Version = statedVersion === null ? LEGACY : statedVersion as Version;
    if (!acceptsJson(request.headers.get('Accept'))) return json({ error: 'Accept application/json' }, 406);
    if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return json({ error: 'Use Content-Type: application/json' }, 415);
    }

    let value: unknown;
    try {
      value = await readJson(request);
    } catch (cause) {
      if (cause instanceof BodyTooLarge) return json({ error: 'MCP request exceeds 8192 bytes' }, 413);
      return error(null, -32700, 'Parse error', 400);
    }
    if (!record(value) || value.jsonrpc !== '2.0') return error(null, -32600, 'Invalid request', 400);
    const { id, method, params } = value;
    const isNotification = !has(value, 'id');
    if (typeof method !== 'string') {
      // JSON-RPC responses are no-ops. The relay never issues server-to-client calls.
      if (method === undefined && validId(id) && (has(value, 'result') !== has(value, 'error'))) {
        return new Response(null, { status: 202, headers: secureHeaders() });
      }
      return error(null, -32600, 'Invalid request', 400);
    }
    if (has(value, 'result') || has(value, 'error') || !method || method.length > 128 ||
        (params !== undefined && !record(params))) return error(null, -32600, 'Invalid request', 400);
    if (isNotification) return new Response(null, { status: 202, headers: secureHeaders() });
    if (!validId(id)) return error(null, -32600, 'Invalid request id', 400);

    switch (method) {
      case 'initialize': {
        if (!isBaseParams(params) || typeof params.protocolVersion !== 'string' || !params.protocolVersion ||
            !record(params.capabilities) || !record(params.clientInfo) || typeof params.clientInfo.name !== 'string' ||
            typeof params.clientInfo.version !== 'string') return error(id, -32602, 'Invalid initialization parameters');
        return result(id, {
          protocolVersion: isVersion(params.protocolVersion) ? params.protocolVersion : SUPPORTED_PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'rise-sponge-relay', version: '1.0.0' },
        });
      }
      case 'ping':
      case 'tools/list': {
        if (params !== undefined && (!isBaseParams(params) || !onlyKeys(params, ['_meta']))) {
          return error(id, -32602, 'Invalid parameters');
        }
        if (method === 'ping') return result(id, {});
        return result(id, { tools: version === LEGACY ? tools.map(({ name, description, inputSchema, annotations }) =>
          ({ name, description, inputSchema, annotations })) : tools });
      }
      case 'tools/call': {
        if (!isBaseParams(params) || !onlyKeys(params, ['name', 'arguments', '_meta']) || typeof params.name !== 'string' ||
            (has(params, 'arguments') && (!record(params.arguments) || Object.keys(params.arguments).length !== 0))) {
          return error(id, -32602, 'Tool arguments must be empty');
        }
        if (params.name === 'wallet_status') return toolResult(id, version, { status: 'ready', mode: 'read-only' });
        if (params.name === 'wallet_balance') {
          try {
            const balance = await boundedBalance(options.getBalance, request.signal);
            if (balance !== null) return toolResult(id, version, balance);
          } catch { /* No provider errors or private response data leave this bridge. */ }
          return result(id, { isError: true, content: [{ type: 'text', text: 'Base USDC balance unavailable.' }] });
        }
        return error(id, -32602, 'Unknown read-only tool');
      }
      default:
        return error(id, -32601, 'Method not found');
    }
  };
}
