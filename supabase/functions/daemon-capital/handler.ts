type JsonMap = Record<string, unknown>;
type Actor = (authorization: string) => Promise<string | null>;
type Rpc = (name: string, args: JsonMap) => Promise<unknown>;
type Evaluate = (frame: unknown, now: number) => unknown;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
};
const respond = (body: unknown, status = 200) => Response.json(body, { status, headers });
const isMap = (value: unknown): value is JsonMap => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOnly = (value: JsonMap, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
class InputError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const maxBytes = 512 * 1024;
async function readBody(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new InputError('Use application/json', 415);
  if (Number(req.headers.get('content-length') ?? '0') > maxBytes) throw new InputError('Request body too large', 413);
  if (!req.body) throw new InputError('Missing request body');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new InputError('Request body too large', 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) { bytes.set(chunk, pos); pos += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
  catch { throw new InputError('Invalid JSON body'); }
}

export function daemonHandler(actor: Actor, rpc: Rpc, evaluate: Evaluate) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const path = parts[parts.length - 2] === 'daemon-capital' ? parts[parts.length - 1] : '';
    try {
      if (path === 'audit' && req.method === 'GET') {
        const after = url.searchParams.get('after') ?? '0';
        if (!/^\d{1,15}$/.test(after)) return respond({ error: 'Invalid audit cursor' }, 400);
        return respond(await rpc('rise_daemon_public_audit', { p_after: Number(after) }));
      }
      const method = path === 'status' ? 'GET' : path === 'proposals' || path === 'control' ? 'POST' : undefined;
      if (!method) return respond({ error: 'Unknown gate route' }, 404);
      if (req.method !== method) return respond({ error: 'Unsupported method' }, 405);
      const token = req.headers.get('authorization');
      if (!token || !/^Bearer [^\s]+$/i.test(token)) return respond({ error: 'Sign in required' }, 401);
      const operator = await actor(token);
      if (!operator || !uuid.test(operator)) return respond({ error: 'Operator required' }, 403);
      if (path === 'status') return respond(await rpc('rise_daemon_command', { p_op: 'status', p_actor: operator }));
      const body = await readBody(req);
      if (!isMap(body) || typeof body.requestId !== 'string' || !uuid.test(body.requestId)) {
        return respond({ error: 'A UUID requestId is required' }, 400);
      }
      const { requestId, ...fields } = body;
      let input: JsonMap, evaluation: unknown = null;
      if (path === 'control') {
        if (!hasOnly(fields, ['expectedVersion','action','reason','reconciled']) ||
            !['halt','restart','heartbeat'].includes(String(fields.action)) ||
            !Number.isSafeInteger(fields.expectedVersion) || Number(fields.expectedVersion) < 0 ||
            (fields.reason !== undefined && (typeof fields.reason !== 'string' || fields.reason.length > 240)) ||
            (fields.reconciled !== undefined && typeof fields.reconciled !== 'boolean')) {
          return respond({ error: 'Invalid control request' }, 400);
        }
        input = fields;
      } else {
        if (!hasOnly(fields, ['frame']) || !isMap(fields.frame)) return respond({ error: 'One proposal frame is required' }, 400);
        if (fields.frame.origin !== 'OPERATOR_ATTESTED') return respond({ error: 'Only operator-attested frames can enter the decision log' }, 422);
        input = fields.frame;
        evaluation = evaluate(input, Date.now());
      }
      const result = await rpc('rise_daemon_command', {
        p_op: path === 'proposals' ? 'proposal' : 'control', p_actor: operator, p_request_id: requestId,
        p_input: input, p_evaluation: evaluation,
      });
      if (isMap(result) && typeof result.error === 'string' && [400,409,422].includes(Number(result.status))) {
        return respond({ error: result.error }, Number(result.status));
      }
      return respond(result);
    } catch (e) {
      if (e instanceof InputError) return respond({ error: e.message }, e.status);
      return respond({ error: 'Gate verification unavailable', executionEnabled: false }, 503);
    }
  };
}
