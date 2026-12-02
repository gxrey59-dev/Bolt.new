import test from 'node:test';
import assert from 'node:assert/strict';
import {createWalletControl, type ReviewCaller} from './control.ts';
import {walletPluginScopes} from './oauth.ts';

const base='https://example.test/functions/v1/rise-wallet-actions';
const oauth={resource:base+'/mcp',issuer:'https://identity.example.test/'};
const identity={...oauth,clientId:'chat-only',subject:'selected-owner'};
const owner:ReviewCaller={client:'owner',operator:'alpha',scopes:[]};
const plugin:ReviewCaller={client:'connector',operator:'alpha',scopes:['wallet:read','wallet:request']};
function fixture(caller:ReviewCaller|null, configure=true) {
  const invocations:Array<{actor:string,operation:string,input:unknown}>=[];
  const handler=createWalletControl({browserOrigin:'https://app.example.test',oauth:configure?oauth:undefined,
    authenticate:async()=>caller,
    invoke:async(actor,operation,input)=>{invocations.push({actor,operation,input});return {state:'request_only'};},
  });
  return {handler,invocations};
}
function post(path:string,input:unknown) {
  return new Request(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
}
const rpc=(method:string,params?:unknown)=>({jsonrpc:'2.0',id:1,method,params});

test('plugin metadata fails closed without an issuer, and advertises exact resource when configured',async()=>{
  assert.equal((await fixture(null,false).handler(post('/mcp',rpc('tools/list')))).status,503);
  const h=fixture(null).handler;
  const response=await h(post('/mcp',rpc('tools/list')));
  assert.equal(response.status,401);
  assert.match(response.headers.get('www-authenticate')??'',/resource_metadata=/);
  const metadata=await (await h(new Request(base+'/.well-known/oauth-protected-resource'))).json();
  assert.equal(metadata.resource,oauth.resource);
});

test('OAuth plugin can create a request but not configure, approve, execute, or impersonate an owner',async()=>{
  const {handler,invocations}=fixture(plugin);
  const args={accountId:'test-id',intent:{kind:'transfer'}};
  let res=await handler(post('/mcp',rpc('tools/call',{name:'wallet_submit_for_review',arguments:args})));
  assert.equal((await res.json()).result.content[0].text,'{"state":"request_only"}');
  assert.deepEqual(invocations,[{actor:'alpha',operation:'request',input:args}]);
  res=await handler(post('',{operation:'approve',input:{id:'txn'}}));
  assert.equal(res.status,401);
  for (const name of ['approve','transfer','sign','execute','trade']) {
    const denied=await handler(post('/mcp',rpc('tools/call',{name,arguments:args})));
    assert.equal((await denied.json()).error.code,-32602);
  }
  assert.equal(invocations.length,1);
});

test('read-only token cannot file a request, and owners cannot call hidden claim or finish',async()=>{
  const r=fixture({...plugin,scopes:['wallet:read']});
  const listed=await (await r.handler(post('/mcp',rpc('tools/list')))).json();
  assert.deepEqual(listed.result.tools.map((t:{name:string})=>t.name),['wallet_request_status']);
  const o=fixture(owner);
  assert.equal((await o.handler(post('',{operation:'approve',input:{digest:'expected'}}))).status,200);
  assert.equal((await o.handler(post('',{operation:'claim',input:{}}))).status,400);
  assert.equal((await o.handler(post('',{operation:'finish',input:{}}))).status,400);
  assert.equal(o.invocations.length,1);
});

test('tokens with wrong actor, audience, scope, issuer, client, or validity do not cross the plugin boundary',()=>{
  const claims={iss:identity.issuer,sub:identity.subject,aud:identity.resource,azp:identity.clientId,exp:1100,scope:'wallet:read wallet:request wallet:execute'};
  const preset=(patch:Record<string,unknown>)=>walletPluginScopes({...claims,...patch},identity,1000);
  assert.deepEqual(preset({}),['wallet:read','wallet:request']);
  for (const bad of [{sub:'another'},{aud:'authenticated'},{iss:'https://evil.test/'},{client_id:'non-chat'},{exp:1000},{nbf:1001},{scope:'wallet:execute'}]) {
    assert.deepEqual(preset(bad),[]);
  }
});
