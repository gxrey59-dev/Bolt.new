import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });

type McpToolResult = {
  result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
  error?: { code: number; message: string };
};

async function getSecret(name: string): Promise<string | null> {
  const { data, error } = await db.from('internal_secrets').select('value').eq('name', name).maybeSingle();
  if (error) throw new Error(`Secret lookup failed for ${name}`);
  return data?.value ?? null;
}

async function mcpRpc(
  url: string,
  token: string,
  method: string,
  params: Record<string, unknown>,
  sessionId: string | null,
  id: number,
): Promise<{ body: McpToolResult; sessionId: string | null }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const newSession = res.headers.get('mcp-session-id');
  let body: McpToolResult = {};
  try {
    body = await res.json();
  } catch {
    body = { error: { code: -32603, message: `Wallet server returned non-JSON response (HTTP ${res.status})` } };
  }
  return { body, sessionId: newSession ?? sessionId };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Operator sign-in required' }, 401);

  try {
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return reply({ error: 'Operator sign-in required' }, 401);
    const operator = await db.from('app_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operator.error || !operator.data) return reply({ error: 'Operator access required' }, 403);

    const [mcpUrl, mcpToken] = await Promise.all([getSecret('paysponge_mcp_url'), getSecret('paysponge_mcp_token')]);
    if (!mcpUrl || !mcpToken) return reply({ error: 'Wallet connection is not configured' }, 503);

    if (req.method === 'GET') {
      const balance = await mcpRpc(mcpUrl, mcpToken, 'tools/call', {
        name: 'get_balance', arguments: { chain: 'all' },
      }, null, 1);
      return reply(balance.body.result ?? balance.body.error ?? { error: 'Empty wallet response' });
    }

    if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

    const body = await req.json().catch(() => null) as { tool?: string; args?: Record<string, unknown> } | null;
    if (!body || typeof body.tool !== 'string' || !/^[\w.-]+$/.test(body.tool)) {
      return reply({ error: 'A tool name is required' }, 400);
    }

    let session: string | null = null;
    let rpcId = 1;
    const init = await mcpRpc(mcpUrl, mcpToken, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'rise-vault-relay', version: '1.0.0' },
    }, session, rpcId++);
    if (init.body.error) return reply({ error: init.body.error.message ?? 'Wallet handshake failed' }, 502);
    session = init.sessionId;

    const call = await mcpRpc(mcpUrl, mcpToken, 'tools/call', {
      name: body.tool, arguments: body.args ?? {},
    }, session, rpcId++);
    const result = call.body.result ?? call.body.error ?? { error: 'Empty wallet response' };
    return reply(result);
  } catch {
    return reply({ error: 'Wallet relay unavailable' }, 503);
  }
});
