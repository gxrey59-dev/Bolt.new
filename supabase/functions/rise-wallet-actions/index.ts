import {createClient} from 'npm:@supabase/supabase-js@2.49.1';
import {createRemoteJWKSet,jwtVerify} from 'npm:jose@5.10.0';
import {createWalletControl} from './control.ts';
import {walletPluginScopes} from './oauth.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth:{persistSession:false,autoRefreshToken:false}});
const project='rise-financial-vault';
const baseUrl='https://bydbweyercozwdxcbase.supabase.co/functions/v1/rise-wallet-actions';
const browserOrigin='https://wu-tang-financial-we-ktxe.bolt.host';
const resource=baseUrl+'/mcp';
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isObj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const keys=(obj:Record<string,unknown>,allowed:readonly string[])=>Object.keys(obj).every(k=>allowed.includes(k));
const required=(k:string)=>Deno.env.get(k)?.trim()??'';

function loadOauth() {
  const issuer=required('RISE_WALLET_PLUGIN_ISSUER');
  const clientId=required('RISE_WALLET_PLUGIN_CLIENT_ID');
  const subject=required('RISE_WALLET_PLUGIN_OWNER_SUBJECT');
  const operator=required('RISE_WALLET_PLUGIN_OPERATOR_ID');
  if (!issuer||!clientId||!subject||!uuid.test(operator)) return null;
  try {
    const origin=new URL(issuer), jwks=new URL(required('RISE_WALLET_PLUGIN_JWKS_URL'));
    if (origin.protocol!=='https:'||jwks.origin!==origin.origin||origin.search||origin.hash||jwks.search||jwks.hash||
      origin.username||origin.password||jwks.username||jwks.password) return null;
    return {issuer,clientId,subject,operator,resource,jwks:createRemoteJWKSet(jwks,{timeoutDuration:3500})};
  } catch { return null; }
}
const oauth=loadOauth();

async function isOperator(id:string) {
  const {data,error}=await db.from('app_operators').select('user_id').eq('user_id',id).maybeSingle().abortSignal(AbortSignal.timeout(3500));
  return !error&&!!data;
}

function afterVerifiedClaims(token:string) {
  try {
    const raw=token.split('.')[1];
    return JSON.parse(atob(raw.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-raw.length%4)%4)));
  } catch { return null; }
}

const handler=createWalletControl({
  browserOrigin,oauth:oauth??undefined,
  async authenticate(req) {
    const token=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{32,3600})$/i)?.[1];
    if (!token) return null;
    const isPlugin=new URL(req.url).pathname.endsWith('/mcp');
    if (isPlugin) {
      if (!oauth) return null;
      try {
        const {payload}=await jwtVerify(token,oauth.jwks,{issuer:oauth.issuer,audience:resource,algorithms:['RS256','ES256']});
        const scopes=walletPluginScopes(payload,oauth);
        return scopes.length&&await isOperator(oauth.operator)?{operator:oauth.operator,client:'connector',scopes}:null;
      } catch {return null;}
    }
    const {data,error}=await db.auth.getUser(token);
    if (error||!data.user||!await isOperator(data.user.id)) return null;
    // Even a valid delegated Supabase OAuth client token cannot make owner decisions here.
    const claims=afterVerifiedClaims(token);
    if (!claims||claims.sub!==data.user.id||claims.client_id!==undefined||claims.azp!==undefined||typeof claims.session_id!=='string') return null;
    return {operator:data.user.id,client:'owner',scopes:[]};
  },
  async invoke(actor,operation,input) {
    let payload:Record<string,unknown>={...input,projectKey:project};
    if (operation==='request') {
      const draft=input.intent;
      if (!keys(input,['accountId','intent'])||typeof input.accountId!=='string'||!uuid.test(input.accountId)||
          !isObj(draft)||!keys(draft,['key','action','amountMinor','payload'])) throw new Error('Invalid action request');
      payload={...draft,projectKey:project,accountId:input.accountId};
    } else if (operation==='snapshot') {
      payload={projectKey:project};
    } else if (operation==='configure'&&input.mode==='capped_auto') {
      // Air gap in this release. Journal tests exercise finite policies, but the public owner API cannot enable automation.
      throw new Error('Live capped automation is not available in this release');
    }
    const {data,error}=await db.rpc('rise_wallet_intents',{a:operation,actor,x:payload}).abortSignal(AbortSignal.timeout(4500));
    if (error||!isObj(data)) throw new Error('Wallet journal unavailable');
    // Only reviewed, bounded RPC responses. The worker operations are not reachable from this server.
    if (typeof data.status==='number'&&data.status>=400) return {status:data.status,error:typeof data.error==='string'?data.error:'Request rejected'};
    return data;
  },
});
Deno.serve(handler);
