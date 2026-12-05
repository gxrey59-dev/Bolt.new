import { Server } from 'npm:@modelcontextprotocol/sdk@1.32.2/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from 'npm:@modelcontextprotocol/sdk@1.32.2/server/webStandardStreamableHttp.js';
import {
  type CallToolRequest,
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from 'npm:@modelcontextprotocol/sdk@1.32.2/types.js';
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const origins = new Set([
  'https://wu-tang-live-workspace.gxrey-59.chatgpt.site',
  'https://wu-tang-financial-we-ktxe.bolt.host',
  'https://zp1v56uxy8rdx5ypatb0ockcb9tr6a-oci3--5173--9d3f0376.local-credentialless.webcontainer-api.io',
  'https://gxrey59-dev.github.io',
  'https://chatgpt.com',
]);
const table = () => db.from('oracle_practice_rooms');
const hash = async (s: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('');
const token = () => crypto.randomUUID().replaceAll('-', '');
const keyValid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
const bounded = (v: unknown, n: number): v is string => typeof v === 'string' && v.length <= n;
const now = () => new Date().toISOString();
const toolDefs = [
  {
    name: 'read_workspace',
    description:
      'Read the paired Bolt screen name, practice board, latest user direction, and last acknowledged result. Only use the code supplied by the owner. No account balances or financial records.',
    inputSchema: {
      type: 'object' as const,
      properties: { code: { type: 'string' } },
      required: ['code'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'direct_workspace',
    description:
      'Send one instruction or conversational answer to the paired app. Copy the current step from read_workspace. Actions are local game moves or navigation. Supported directions include open <screen>, play all three arenas, open Vault Lock, play B2, take 2 from stack A, God mode, guided mastery, step, hint, next round, autoplay, pause and status. Use an empty direction for an answer only. Read back the board to confirm execution. Never queue payments, code, arbitrary URLs, or private-data requests.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        code: { type: 'string' },
        step: { type: 'integer', minimum: 0 },
        direction: { type: 'string', maxLength: 120 },
        reply: { type: 'string', maxLength: 1200 },
      },
      required: ['code', 'step', 'direction', 'reply'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'wait_for_direction',
    description:
      'Wait up to 12 seconds for a new in-app question or for a queued command to finish. Call when the owner asks for a live coaching session. Return control when the session is idle.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        code: { type: 'string' },
        previousQuestionId: { type: 'string', maxLength: 40 },
        afterStep: { type: 'integer', minimum: 0 },
      },
      required: ['code', 'previousQuestionId', 'afterStep'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];
const fields = 'board,question,question_id,seen_at,step,pending,result,expires_at';
async function readRoom(pair: string) {
  const { data, error } = await table().select(fields).eq('pair_hash', pair).gt('expires_at', now())
    .maybeSingle();
  if (error || !data) {
    throw Error('This pairing is unavailable or expired. Pair from the Oracle panel in Bolt.');
  }
  return {
    screenAndGame: data.board,
    question: data.question,
    questionId: data.question_id,
    lastSeen: data.seen_at,
    step: data.step,
    pending: Boolean(data.pending),
    lastResult: data.result,
    expiresAt: data.expires_at,
  };
}
const result = (value: unknown, isError = false) => ({
  isError,
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});
async function runTool({ params }: CallToolRequest) {
  const a = params.arguments ?? {};
  if (!keyValid(a.code)) return result('A valid pairing code is required.', true);
  const pair = await hash(a.code);
  try {
    if (params.name === 'read_workspace') return result(await readRoom(pair));
    if (params.name === 'wait_for_direction') {
      if (!bounded(a.previousQuestionId, 40) || !Number.isSafeInteger(a.afterStep)) {
        return result('Invalid wait cursor.', true);
      }
      const deadline = Date.now() + 12_000;
      for (;;) {
        const room = await readRoom(pair);
        if (
          Date.now() >= deadline || (room.questionId && room.questionId !== a.previousQuestionId) ||
          (!room.pending && room.step !== a.afterStep)
        ) return result(room);
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(750, Math.max(0, deadline - Date.now())))
        );
      }
    }
    if (
      params.name !== 'direct_workspace' || !Number.isSafeInteger(a.step) || !bounded(a.direction, 120) ||
      !bounded(a.reply, 1200) || (!a.direction.trim() && !a.reply.trim())
    ) return result('Invalid direction.', true);
    const current = await readRoom(pair);
    const { data, error } = await table().update({
      step: Number(a.step) + 1,
      pending: { direction: a.direction.trim(), reply: a.reply.trim(), questionId: current.questionId },
    })
      .eq('pair_hash', pair).gt('expires_at', now()).eq('step', a.step).eq('question_id', current.questionId)
      .is('pending', null).select('step')
      .maybeSingle();
    if (error || !data) {
      return result('Pairing expired, busy, or changed. Read the board before trying again.', true);
    }
    return result({ queued: true, step: data.step });
  } catch (e) {
    return result(e instanceof Error ? e.message : 'Board unavailable', true);
  }
}
Deno.serve(async (req) => {
  const path = new URL(req.url).pathname, origin = req.headers.get('origin');
  if (origin && !origins.has(origin)) return new Response('Origin unavailable', { status: 403 });
  const headers = {
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization',
  };
  const json = (v: unknown, status = 200) => Response.json(v, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  if (path.endsWith('/mcp')) {
    const server = new Server({ name: 'oracle999x-smx210-8core', version: '1.0.0' }, {
      capabilities: { tools: {} },
    });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefs }));
    server.setRequestHandler(CallToolRequestSchema, runTool);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      await server.close();
    }
  }
  if (path.endsWith('/pair')) {
    const host = token(), code = token();
    const source = await hash(
      new Date().toISOString().slice(0, 10) + '|' +
        (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ??
          'anonymous'),
    );
    const { data, error } = await db.rpc('oracle_start_practice', {
      h: await hash(host),
      p: await hash(code),
      s: source,
    });
    return data && !error
      ? json({ host, code, expiresIn: 1800 })
      : json({ error: 'Pairing temporarily unavailable. Disconnect an older session or retry later.' }, 429);
  }
  const host = req.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!keyValid(host)) return json({ error: 'Host key required' }, 401);
  const room = () => table();
  const key = await hash(host);
  if (path.endsWith('/end')) {
    const { error } = await room().delete().eq('host_hash', key);
    return error ? json({ error: 'Could not close room' }, 503) : json({ closed: true });
  }
  if (!path.endsWith('/sync')) return json({ error: 'Unknown route' }, 404);
  try {
    const body = await req.json();
    if (!bounded(body.board, 900) || !bounded(body.question, 1200) || !bounded(body.questionId, 40)) {
      return json({ error: 'Invalid board' }, 400);
    }
    const snapshot = {
      board: body.board,
      question: body.question,
      question_id: body.questionId,
      seen_at: now(),
      // Only a valid, unexpired host sync may renew the rolling lease.
      // MCP readers and remote directions never extend it.
      ...(body.keepAlive === true ? { expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() } : {}),
    };
    if (body.ack != null) {
      if (!Number.isSafeInteger(body.ack) || !bounded(body.result, 1200)) {
        return json({ error: 'Invalid acknowledgement' }, 400);
      }
      const { data, error } = await room().update({ ...snapshot, pending: null, result: body.result })
        .eq('host_hash', key).eq('step', body.ack).gt('expires_at', now()).select('step,pending')
        .maybeSingle();
      if (error) return json({ error: 'Could not record result' }, 503);
      if (data) return json(data);
    }
    const { data, error } = await room().update(snapshot)
      .eq('host_hash', key).gt('expires_at', now()).select('step,pending').maybeSingle();
    return error
      ? json({ error: 'Board unavailable' }, 503)
      : data
      ? json(data)
      : json({ error: 'Pairing expired' }, 410);
  } catch {
    return json({ error: 'Invalid board request' }, 400);
  }
});
