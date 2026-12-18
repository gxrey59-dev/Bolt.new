import assert from 'node:assert/strict';
import test from 'node:test';
import { createMcpHandler, SUPPORTED_PROTOCOLS } from './handler.ts';

const balance = { asset: 'USDC', chain: 'base', availableAtomic: '9999999999999999', decimals: 6 };
const supported = '2025-11-25';
function post(body: unknown, headers: HeadersInit = {}) {
  const h = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer fixture' });
  new Headers(headers).forEach((v,k) => h.set(k,v));
  return new Request('https://relay.example/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: h });
}
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
function fixture(overrides: Partial<Parameters<typeof createMcpHandler>[0]> = {}) {
  let hits = 0;
  const handler = createMcpHandler({
    authorize: request => request.headers.get('Authorization') === 'Bearer fixture',
    getBalance: () => { hits++; return { ...balance, privateKey: 'NEVER-SERIALIZE', upstream: { apiToken: 'NEVER-SERIALIZE' } }; },
    ...overrides,
  });
  return { handler, calls: () => hits };
}

test('versions echo a supported declaration or offer the preferred alternative, with no session', async () => {
  const f = fixture();
  const params = { capabilities: {}, clientInfo: {name: 'client', version: '1.0.0'} };
  for (const version of [...SUPPORTED_PROTOCOLS, '2099-12-31']) {
    const response = await f.handler(post(rpc('initialize', { protocolVersion: version, ...params })));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('mcp-session-id'), null);
    const body = await response.json();
    assert.equal(body.result.protocolVersion, version === '2099-12-31' ? supported : version);
    assert.deepEqual(body.result.capabilities, { tools: { listChanged: false } });
  }
  assert.equal((await f.handler(post(rpc('ping'), { 'MCP-Protocol-Version': '2099-12-31' }))).status, 400);
  assert.equal((await (await f.handler(post(rpc('initialize', {})))).json()).error.code, -32602);
  assert.equal(f.calls(), 0);
});

test('authentication and exact-origin validation gate all reads, not just balance', async () => {
  const f = fixture({allowedOrigins: ['https://client.example'], unauthorizedHeaders: { 'WWW-Authenticate': 'Bearer realm="sponge"' }});
  const unauthorized = await f.handler(post(rpc('tools/list'), { Authorization: '' }));
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('www-authenticate'), 'Bearer realm="sponge"');
  assert.equal(unauthorized.headers.get('cache-control'), 'no-store');
  const deny = await f.handler(post(rpc('tools/call', { name: 'wallet_balance' }), { Origin: 'https://client.example.evil.test' }));
  assert.equal(deny.status, 403);
  assert.equal(f.calls(), 0);
  const approved = await f.handler(post(rpc('tools/call', { name: 'wallet_balance' }), { Origin: 'https://client.example' }));
  assert.equal(approved.status, 200);
  assert.equal(f.calls(), 1);
  const broken = await fixture({ authorize: () => { throw Error('private auth detail'); } }).handler(post(rpc('tools/list')));
  assert.equal(broken.status, 503);
  assert.doesNotMatch(await broken.text(), /private auth detail/);
});

test('advertises just two read-only tools and never invokes balance for status', async () => {
  const f = fixture();
  const header = {'MCP-Protocol-Version': supported};
  const list = await (await f.handler(post(rpc('tools/list'), header))).json();
  assert.deepEqual(list.result.tools.map(t => t.name), ['wallet_status','wallet_balance']);
  assert.ok(list.result.tools.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  assert.ok(list.result.tools.every(t => t.inputSchema.additionalProperties === false));
  assert.ok(list.result.tools.every(t => t.outputSchema.additionalProperties === false));
  const ping = await (await f.handler(post(rpc('ping',undefined,'opaque-id'),header))).json();
  assert.deepEqual(ping,{jsonrpc:'2.0',id:'opaque-id',result:{}});
  const status = await (await f.handler(post(rpc('tools/call', { name: 'wallet_status', arguments: {} }), header))).json();
  assert.deepEqual(status.result.structuredContent, { status: 'ready', mode: 'read-only' });
  assert.equal(f.calls(), 0);
});

test('no tool forwarding, data exposure, or authorization-context injection', async () => {
  const f = fixture();
  const headers = {'MCP-Protocol-Version':supported};
  for (const method of ['resources/read','prompts/get','wallet/send','__proto__']) {
    assert.equal((await (await f.handler(post(rpc(method),headers))).json()).error.code,-32601);
  }
  for (const params of [
    {name:'wallet_send'},
    {name:'wallet_balance',arguments:{chain:'solana'}},
    {name:'wallet_balance',arguments:null},
    {name:'wallet_status',_meta:'not object'},
    {name:'wallet_balance',providerSecret:'false transport secret'},
  ]) {
    assert.equal((await (await f.handler(post(rpc('tools/call',params),headers))).json()).error.code,-32602);
  }
  assert.equal(f.calls(),0);
  const response = await f.handler(post(rpc('tools/call',{name:'wallet_balance'}),headers));
  assert.equal(response.headers.get('cache-control'),'no-store');
  const out = await response.text();
  assert.doesNotMatch(out,/NEVER-SERIALIZE/);
  const msg = JSON.parse(out);
  assert.deepEqual(msg.result.structuredContent,balance);
  assert.deepEqual(JSON.parse(msg.result.content[0].text),balance);
  assert.equal(f.calls(),1);
  const legacy = await (await f.handler(post(rpc('tools/call',{name:'wallet_balance'})))).json();
  assert.equal(legacy.result.structuredContent,undefined);
  assert.deepEqual(JSON.parse(legacy.result.content[0].text),balance);
});

test('invalid provider objects and upstream errors never become false zero balances or expose internals', async () => {
  for (const result of [
    { ...balance, availableAtomic: '00' }, { ...balance, chain: 'ethereum' },
    { ...balance, asset: 'USDT' }, { ...balance, decimals: 18 },
    { ...balance, availableAtomic: ((1n << 256n)).toString() },
    { ...balance, availableAtomic: -1 }, { ...balance, availableAtomic: '1.5' },
    { ...balance, availableAtomic: '-1' }, null,
  ]) {
    const f = fixture({getBalance: () => result});
    assert.deepEqual((await (await f.handler(post(rpc('tools/call',{name:'wallet_balance'})))).json()).result, {
      isError:true, content:[{type:'text',text:'Base USDC balance unavailable.'}],
    });
  }
  const f = fixture({getBalance: () => { throw Error('bad secret token'); }});
  assert.doesNotMatch(await (await f.handler(post(rpc('tools/call',{name:'wallet_balance'})))).text(),/bad secret token/);
});

test('oversized, malformed, unsupported and notification messages cannot trigger wallet work', async () => {
  const f = fixture();
  assert.equal((await f.handler(post(rpc('ping'),{'Content-Length':'9999'}))).status,413);
  assert.equal((await f.handler(post(rpc('tools/call',{name:'wallet_balance',arguments:{pad:'😀'.repeat(5000)}})))).status,413);
  assert.equal((await f.handler(post('{'))).status,400);
  assert.equal((await f.handler(post([rpc('ping')]))).status,400);
  assert.equal((await f.handler(post({...rpc('ping'),id:null}))).status,400);
  assert.equal((await f.handler(post(rpc('ping'),{'Content-Type':'text/plain'}))).status,415);
  assert.equal((await f.handler(post(rpc('ping'),{Accept:'text/event-stream'}))).status,406);
  assert.equal((await f.handler(new Request('https://relay.example/mcp',{headers:{Authorization:'Bearer fixture'}}))).status,405);
  const response = await f.handler(post({jsonrpc:'2.0',method:'notifications/initialized'}));
  assert.equal(response.status,202);
  assert.equal(await response.text(),'');
  assert.equal((await f.handler(post({jsonrpc:'2.0',method:'tools/call',params:{name:'wallet_balance'}}))).status,202);
  assert.equal(f.calls(),0);
});
