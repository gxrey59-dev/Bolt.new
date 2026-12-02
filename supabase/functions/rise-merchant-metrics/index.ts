import { Server } from 'npm:@modelcontextprotocol/sdk@1.32.2/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from 'npm:@modelcontextprotocol/sdk@1.32.2/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolRequest } from 'npm:@modelcontextprotocol/sdk@1.32.2/types.js';
import { publicReputation } from '../_shared/publicReputation.ts';

const tool = {
  name: 'get_merchant_metrics',
  description: 'Read the all-time public Bolt merchant receipt count, buyer-wallet counts, and gross Base USDC received. These figures do not establish profit or customer identity.',
  inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const reputationUrl = new URL('/functions/v1/agent-merchant/reputation', Deno.env.get('SUPABASE_URL'));

Deno.serve(async request => {
  if (!new URL(request.url).pathname.endsWith('/mcp')) return new Response(null, { status: 404 });
  const origin = request.headers.get('Origin');
  if (origin && origin !== 'https://chatgpt.com') return new Response(null, { status: 403 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

  const server = new Server({ name: 'bolt-merchant-metrics', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [tool] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }: CallToolRequest) => {
    if (params.name !== tool.name || Object.keys(params.arguments ?? {}).length) {
      return { isError: true, content: [{ type: 'text', text: 'Use get_merchant_metrics with no arguments.' }] };
    }
    try {
      const response = await fetch(reputationUrl, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('Unavailable');
      const raw = await response.json();
      if (raw?.scope !== 'all_recorded_verified_merchant_receipts' || raw.network !== 'eip155:8453' ||
          raw.asset !== 'USDC' || raw.assetDecimals !== 6) throw new Error('Unexpected reporting basis');
      const summary = publicReputation(raw);
      const atomic = summary.grossUsdcAtomic.padStart(7, '0');
      const grossUsdc = atomic.slice(0, -6) + '.' + atomic.slice(-6);
      const metrics = { ...summary, grossUsdc, retrievedAt: new Date().toISOString() };
      return { structuredContent: metrics, content: [{ type: 'text', text: JSON.stringify(metrics) }] };
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'Bolt merchant metrics are unavailable. Retry later.' }] };
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
});
