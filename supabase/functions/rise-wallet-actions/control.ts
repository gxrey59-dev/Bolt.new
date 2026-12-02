const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
type OwnerOperation = 'snapshot' | 'register_account' | 'configure' | 'request' | 'approve' | 'reject';
export type ReviewCaller = { operator: string; client: 'owner' | 'connector'; scopes: readonly string[] };
type Options = {
  authenticate: (request: Request) => Promise<ReviewCaller | null>;
  invoke: (actor: string, operation: OwnerOperation, input: Row) => Promise<unknown>;
  browserOrigin: string;
  oauth?: { resource: string; issuer: string };
};

const browserOperations = new Set<OwnerOperation>(['snapshot', 'register_account', 'configure', 'request', 'approve', 'reject']);
const scopes = ['wallet:read', 'wallet:request'];
const noInput = { type: 'object', properties: {}, additionalProperties: false };
const readTool = {
  name: 'wallet_request_status', description: 'List your recorded wallet action requests and execution status. Does not sign or send funds.',
  inputSchema: noInput, annotations: {readOnlyHint: true, destructiveHint: false},
};
const draftTool = {
  name: 'wallet_submit_for_review', description: 'Record a request for manual or owner review. Never executes, signs, or submits an order.',
  inputSchema: {type:'object',required:['accountId','intent'],additionalProperties:false,properties:{
    accountId:{type:'string',format:'uuid'},
    intent:{type:'object',description:'An exact Base USDC transfer, x402 request, domain-bound wallet sign-in, or spot-trade intent. A server policy validates the fields.'},
  }}, annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true},
};

async function body(req: Request): Promise<unknown> {
  if (req.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') throw new Error('content-type');
  const reader = req.body?.getReader();
  if (!reader) throw new Error('body');
  const d = new TextDecoder('utf-8', {fatal:true});
  let raw = '', size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) { void reader.cancel().catch(() => {}); throw new Error('size'); }
      raw += d.decode(part.value, {stream:true});
    }
    return JSON.parse(raw + d.decode());
  } finally { reader.releaseLock(); }
}

export function createWalletControl(options: Options) {
  const authURL = options.oauth?.resource;
  const resourceMetadata = authURL ? authURL.replace(/\/mcp$/, '/.well-known/oauth-protected-resource') : undefined;
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname;
    const origin = req.headers.get('origin');
    const mcp = path.endsWith('/mcp');
    const headers = new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'});
    if (origin && origin !== options.browserOrigin) return Response.json({error:'Origin rejected'}, {status:403,headers});
    if (origin === options.browserOrigin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Headers','authorization, apikey, content-type, x-client-info');
      headers.set('Access-Control-Allow-Methods','POST, OPTIONS');
    }
    const reply = (x: unknown, status=200) => Response.json(x, {status,headers});
    if (path.endsWith('/.well-known/oauth-protected-resource') && req.method==='GET') {
      if (!options.oauth) return reply({error:'Plugin OAuth not configured'},503);
      return reply({resource:options.oauth.resource,authorization_servers:[options.oauth.issuer],scopes_supported:scopes,bearer_methods_supported:['header']});
    }
    if (req.method==='OPTIONS' && origin===options.browserOrigin) return new Response(null,{status:204,headers});
    if (mcp && !options.oauth) return reply({error:'Plugin OAuth not configured'},503);
    let caller: ReviewCaller | null = null;
    try { caller = await options.authenticate(req); } catch { return reply({error:'Unable to authorize requester'},503); }
    if (!caller || (mcp ? caller.client!=='connector' : caller.client!=='owner')) {
      if (mcp && resourceMetadata) headers.set('WWW-Authenticate', `Bearer resource_metadata="${resourceMetadata}", scope="wallet:read"`);
      return reply({error:'Authorized wallet access required'},401);
    }
    if (req.method!=='POST') return reply({error:'Use POST'},405);
    let data: unknown;
    try { data = await body(req); } catch { return reply({error:'Invalid JSON request'},400); }
    if (!isRow(data)) return reply({error:'Invalid request'},400);

    if (!mcp) {
      const {operation, input} = data;
      if (typeof operation!=='string' || !browserOperations.has(operation as OwnerOperation) || !isRow(input) || Object.keys(data).length!==2)
        return reply({error:'Unknown owner review operation'},400);
      try { return reply(await options.invoke(caller.operator, operation as OwnerOperation, input)); }
      catch { return reply({error:'Wallet review operation rejected'},422); }
    }

    const {id, method, params} = data;
    if (data.jsonrpc!=='2.0' || typeof method!=='string') return reply({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}},400);
    if (!Object.hasOwn(data,'id')) {
      if (method==='notifications/initialized') return new Response(null,{status:202,headers});
      return reply({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Expected a request ID'}},400);
    }
    if (!((typeof id==='string'&&id.length<=128)||(typeof id==='number'&&Number.isSafeInteger(id))))
      return reply({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid ID'}},400);
    const result = (value: unknown) => reply({jsonrpc:'2.0',id,result:value});
    const error = (code: number, message: string) => reply({jsonrpc:'2.0',id,error:{code,message}});
    const canRead=caller.scopes.includes('wallet:read'), canRequest=caller.scopes.includes('wallet:request');
    if (method==='initialize') {
      const requested=isRow(params)&&typeof params.protocolVersion==='string'?params.protocolVersion:'';
      if (!requested) return error(-32602,'Protocol version required');
      return result({protocolVersion:versions.includes(requested)?requested:versions[0],capabilities:{tools:{listChanged:false}},serverInfo:{name:'rise-wallet-review',version:'1.0.0'}});
    }
    if (method==='ping') return result({});
    if (method==='tools/list') return result({tools:[...(canRead?[readTool]:[]),...(canRequest?[draftTool]:[])]});
    if (method!=='tools/call'||!isRow(params)) return error(-32601,'Unsupported MCP method');
    const input=params.arguments??{};
    if (!isRow(input)) return error(-32602,'Invalid tool arguments');
    const read=params.name===readTool.name&&canRead&&Object.keys(input).length===0;
    const draft=params.name===draftTool.name&&canRequest&&Object.keys(input).length===2&&typeof input.accountId==='string'&&isRow(input.intent);
    if (!read&&!draft) return error(-32602,'Unknown or unavailable tool');
    try {
      const out=await options.invoke(caller.operator, read?'snapshot':'request',input);
      return result({content:[{type:'text',text:JSON.stringify(out)}]});
    } catch { return result({isError:true,content:[{type:'text',text:'Wallet review operation rejected.'}]}); }
  };
}
