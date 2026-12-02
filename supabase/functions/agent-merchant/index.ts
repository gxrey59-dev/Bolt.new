import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { keccak256, toBytes } from 'npm:viem@2.21.55';
import { AMOUNT, ASSET, NETWORK, PAY_TO, TERMS, createMerchant, type Payment } from './merchant.ts';

const project = Deno.env.get('SUPABASE_URL')!;
const db = createClient(project, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const token = ASSET.toLowerCase();
const authTopic = keccak256(toBytes('AuthorizationUsed(address,bytes32)'));
const transferTopic = keccak256(toBytes('Transfer(address,address,uint256)'));
const pad = (wallet: string) => '0x' + wallet.slice(2).toLowerCase().padStart(64, '0');
const baseRpc = Deno.env.get('AUTOCASH_BASE_RPC_URL')?.trim() || 'https://mainnet.base.org';
const facilitator = 'https://facilitator.payai.network';
const paymentRequest = (p: Payment) => ({ x402Version: 2, paymentPayload: p.raw, paymentRequirements: TERMS });

async function submit(path: 'verify' | 'settle', p: Payment) {
  const res = await fetch(`${facilitator}/${path}`, { method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(paymentRequest(p)),
    signal: AbortSignal.timeout(path === 'verify' ? 6000 : 12000) });
  const result = await res.json();
  if (!res.ok && !(path === 'verify' && result?.isValid === false) && !(path === 'settle' && result?.success === false))
    throw Error('Payment facilitator unavailable');
  return result;
}
async function rpc(method: string, params: unknown[] = []) {
  const res = await fetch(baseRpc, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw Error('Base RPC unavailable');
  const result = await res.json();
  if (result?.error || !('result' in result)) throw Error('Base RPC error');
  return result.result;
}
async function head() {
  const [n, chainId] = await Promise.all([rpc('eth_blockNumber'), rpc('eth_chainId')]);
  if (chainId !== '0x2105') throw Error('Payment RPC is not Base mainnet');
  if (!/^0x[0-9a-f]{1,16}$/.test(n)) throw Error('Invalid Base block height');
  return n as string;
}
async function confirm(tx: string, p: Payment) {
  const receipt = await rpc('eth_getTransactionReceipt', [tx]);
  if (receipt?.status !== '0x1' || receipt.transactionHash?.toLowerCase() !== tx.toLowerCase() || !Array.isArray(receipt.logs)) return false;
  const logs = receipt.logs.filter((log: { address: string; removed?: boolean }) => log.address?.toLowerCase() === token && log.removed !== true);
  return logs.some((log: {topics?: string[]}, i: number) => {
    const next = logs[i+1];
    return log.topics?.[0] === authTopic && log.topics[1] === pad(p.payer) && log.topics[2] === p.nonce
      && next?.topics?.[0] === transferTopic && next.topics[1] === pad(p.payer) && next.topics[2] === pad(PAY_TO)
      && /^0x[0-9a-f]{64}$/.test(next.data) && BigInt(next.data) === BigInt(AMOUNT);
  });
}
async function find(p: Payment, start: string) {
  const low = BigInt(start), latest = BigInt(await head());
  if (low > latest) return null;
  const cutoff = low + 350n; // Five-minute authorization on Base; bound searches as receipts age.
  const high = latest < cutoff ? latest : cutoff;
  const entries = await rpc('eth_getLogs', [{ address: ASSET, fromBlock: start, toBlock: '0x'+high.toString(16),
    topics: [authTopic, pad(p.payer), p.nonce] }]);
  if (!Array.isArray(entries)) throw Error('Invalid logs');
  return entries.find(log => !log.removed && /^0x[0-9a-f]{64}$/.test(log.transactionHash))?.transactionHash ?? null;
}
async function storage(op: 'load' | 'claim' | 'finish', p: Payment, args = {}) {
  const { data, error } = await db.rpc('rise_agent_merchant_receipt', { op, p: p.payer, n: p.nonce, ...args });
  if (error) throw Error('Merchant receipt storage unavailable');
  return data;
}
Deno.serve(createMerchant({
  verify: async p => {
    const result = await submit('verify', p);
    return result.isValid === true && result.payer?.toLowerCase() === p.payer;
  },
  settle: async p => {
    const result = await submit('settle', p);
    return result.success === true && result.network === NETWORK && result.payer?.toLowerCase() === p.payer &&
      typeof result.transaction === 'string' ? result.transaction : null;
  },
  head, confirm, find,
  load: p => storage('load', p),
  claim: (p, d, b) => storage('claim', p, { d, b }),
  finish: async (p, t) => { await storage('finish', p, { t }); },
  publicStats: async () => {
    const { data, error } = await db.rpc('rise_agent_merchant_public_stats').abortSignal(AbortSignal.timeout(4000));
    if (error) throw Error('Merchant aggregate unavailable');
    return data;
  },
}, 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant'));
