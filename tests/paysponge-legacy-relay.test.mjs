import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRelay, PROVIDER } from '../supabase/functions/paysponge-relay/relay.ts';

const relayUrl = 'https://example.test/functions/v1/paysponge-relay';
const sampleBalance = { base: { address: '0x0000000000000000000000000000000000000000', balances: [] } };
const balance = { content: [{ type: 'text', text: JSON.stringify(sampleBalance) }] };
const credential = 'fake-test-key-not-for-use';
const owner = 'test.jwt.not-real.abcdefghijklmnopqr';
const authHeader = { Authorization: 'Bearer ' + owner };
const request = (body, headers = {}) => new Request(relayUrl, {
  method: 'POST', headers: { ...authHeader, 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

function setup(override = {}) {
  const calls = [];
  const handler = createRelay({
    authenticate: override.authenticate ?? (async token => {
      calls.push(['operator', token]);
      return 'operator';
    }),
    configuration: async () => {
      calls.push(['configuration']);
      return override.cfg ?? { url: PROVIDER, token: credential };
    },
    fetch: async (target, init) => {
      calls.push(['provider', target, init]);
      return override.response ? await override.response(target, init)
        : Response.json({ jsonrpc: '2.0', id: 1, result: balance });
    },
  });
  return { handler, calls };
}

test('unsigned callers are rejected before authentication or provider work', async () => {
  const { handler, calls } = setup();
  const result = await handler(new Request(relayUrl));
  assert.equal(result.status, 401);
  assert.deepEqual(calls, []);
});

test('authenticated non-operator cannot read balances', async () => {
  const { handler, calls } = setup({ authenticate: async () => 'forbidden' });
  const result = await handler(new Request(relayUrl, { headers: authHeader }));
  assert.equal(result.status, 403);
  assert.deepEqual(calls, []);
});

test('GET preserves successful MCP result shape and fixed read-only RPC', async () => {
  const { handler, calls } = setup();
  const result = await handler(new Request(relayUrl + '?tool=transfer&chain=base', { headers: authHeader }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), balance);
  const [handshakeKind, , handshakeOptions] = calls[2];
  assert.equal(handshakeKind, 'provider');
  assert.deepEqual(JSON.parse(handshakeOptions.body).method, 'initialize');
  assert.equal(handshakeOptions.headers['mcp-session-id'], undefined);
  const [kind, url, options] = calls[3];
  assert.equal(kind, 'provider');
  assert.equal(url, PROVIDER);
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.Authorization, 'Bearer ' + credential);
  assert.deepEqual(JSON.parse(options.body), {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_balance', arguments: { chain: 'all' } },
  });
});

test('provider session id from the handshake is echoed on the balance call', async () => {
  const { handler, calls } = setup({
    response: (target, init) => init.body.includes('initialize')
      ? new Response(null, { status: 200, headers: { 'mcp-session-id': 'session-42' } })
      : Response.json({ jsonrpc: '2.0', id: 1, result: balance }),
  });
  const result = await handler(new Request(relayUrl, { headers: authHeader }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), balance);
  assert.equal(calls[3][2].headers['mcp-session-id'], 'session-42');
});

test('POST accepts only get_balance and a canonical supported chain', async () => {
  const { handler, calls } = setup();
  for (const tool of ['transfer', 'approve_plan', 'submit_plan', 'create_x402_payment', 'x402_fetch']) {
    assert.equal((await handler(request({ tool, args: { chain: 'base' } }))).status, 403);
  }
  for (const body of [
    { tool: 'get_balance', args: { chain: 'base', to: 'reject' } },
    { tool: 'get_balance', args: { chain: 'BASE' } },
    { tool: 'get_balance', args: { chain: ['base'] } },
    { tool: 'get_balance', args: { chain: null } },
    { tool: 'get_balance', url: PROVIDER },
    '{"tool":"get_balance","args":{"__proto__":{"chain":"base"}}}',
  ]) assert.equal((await handler(request(body))).status, 400);
  assert.ok(calls.every(([kind]) => kind === 'operator'));
  assert.equal((await handler(request({ tool: 'get_balance', args: { chain: 'base' } }))).status, 200);
  assert.deepEqual(JSON.parse(calls.at(-1)[2].body).params, { name: 'get_balance', arguments: { chain: 'base' } });
});

test('body is bounded even without Content-Length and before secret lookup', async () => {
  const { handler, calls } = setup();
  assert.equal((await handler(request('{"tool":"' + 'q'.repeat(1500) + '"}'))).status, 413);
  assert.equal((await handler(request({ tool: 'get_balance' }, { 'Content-Length': '2000' }))).status, 413);
  assert.equal((await handler(request('{'))).status, 400);
  assert.equal((await handler(request({ tool: 'get_balance' }, { 'Content-Type': 'text/plain' }))).status, 415);
  assert.ok(calls.every(([kind]) => kind === 'operator'));
});

test('configuration cannot send credential to another URL', async () => {
  for (const url of [
    'http://api.wallet.paysponge.com/mcp', 'https://api.wallet.paysponge.com/mcp?redirect=example.test',
    'https://api.wallet.paysponge.com.example.test/mcp', PROVIDER + '/',
  ]) {
    const { handler, calls } = setup({ cfg: { url, token: credential } });
    assert.equal((await handler(new Request(relayUrl, { headers: authHeader }))).status, 503);
    assert.equal(calls.some(([kind]) => kind === 'provider'), false);
  }
});

test('provider errors, redirects, oversize and malformed responses do not reach caller', async () => {
  const leaked = 'private diagnostic value';
  for (const response of [
    () => new Response(leaked, { status: 502 }),
    () => new Response(leaked, { status: 302, headers: { Location: 'https://example.test' } }),
    () => { throw new Error(leaked); },
    () => Response.json({ jsonrpc: '2.0', id: 1, error: { message: leaked } }),
    () => Response.json({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: leaked }] } }),
    () => Response.json({ jsonrpc: '2.0', id: 99, result: { content: [{ type: 'text', text: leaked }] } }),
    () => new Response('malformed ' + leaked, { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: leaked.repeat(4000) }] } }),
  ]) {
    const { handler } = setup({ response });
    const result = await handler(new Request(relayUrl, { headers: authHeader }));
    assert.ok([502, 503].includes(result.status), result.status);
    assert.doesNotMatch(await result.text(), /private diagnostic value/);
  }
});

test('finite official SSE payload preserves the same result shape', async () => {
  const { handler } = setup({
    response: () => new Response(
      'event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: 1, result: balance }) + '\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    ),
  });
  const result = await handler(new Request(relayUrl, { headers: authHeader }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), balance);
});
