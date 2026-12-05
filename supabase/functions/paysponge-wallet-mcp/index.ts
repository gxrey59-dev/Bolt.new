import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { createMcpHandler } from './handler.ts';

const PROJECT_URL = 'https://bydbweyercozwdxcbase.supabase.co';
const BASE_RPC = 'https://mainnet.base.org';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const WALLET = (Deno.env.get('SPONGE_RELAY_PAYER_ADDRESS') ?? '').trim().toLowerCase().replace(/^0x/, '');
const BALANCE_OF = '0x70a08231' + WALLET.padStart(64, '0');
const PROJECT_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CONNECTOR_DIGEST = Deno.env.get('SPONGE_RELAY_CLIENT_TOKEN_SHA256')?.trim().toLowerCase() ?? '';
const db = createClient(PROJECT_URL, PROJECT_KEY, {auth: {persistSession: false, autoRefreshToken: false}});

async function authorize(req: Request) {
  const token = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.~-]{20,3600})$/i)?.[1];
  if (!token) return false;
  if (/^[a-f0-9]{64}$/.test(token)) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    return /^[a-f0-9]{64}$/.test(CONNECTOR_DIGEST) && digest === CONNECTOR_DIGEST;
  }
  if (!/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return false;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return false;
  const result = await db.from('app_operators').select('user_id').eq('user_id', data.user.id).maybeSingle().abortSignal(AbortSignal.timeout(4000));
  return !result.error && !!result.data;
}

async function rpc(id: number, method: string, params: unknown[], signal: AbortSignal) {
  const response = await fetch(BASE_RPC, {
    method: 'POST', redirect: 'error', headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id, method, params}), signal,
  });
  if (!response.ok) throw new Error('Base unavailable');
  const data = await response.json();
  if (data?.id !== id || data?.error || typeof data?.result !== 'string') throw new Error('Unusable Base data');
  return data.result;
}

Deno.serve(createMcpHandler({
  authorize,
  allowedOrigins: ['https://bolt.new', 'https://wu-tang-financial-we-ktxe.bolt.host'],
  async getBalance(signal) {
    if (!/^[a-f0-9]{40}$/.test(WALLET)) throw new Error('Wallet not configured');
    const [chain, balance] = await Promise.all([
      rpc(1, 'eth_chainId', [], signal),
      rpc(2, 'eth_call', [{to: USDC, data: BALANCE_OF}, 'latest'], signal),
    ]);
    if (chain !== '0x2105' || !/^0x[0-9a-f]{64}$/i.test(balance)) throw new Error('Invalid live Base USDC response');
    return {asset: 'USDC', chain: 'base', availableAtomic: BigInt(balance).toString(), decimals: 6};
  },
}));
