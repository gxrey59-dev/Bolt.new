import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { AWAITING_FINALITY, BASE_USDC, normalizeHash, sweepUnits, validRecipient, verifyPayment, type Rpc } from './payment-proof.ts';
import { readWalletStats } from './wallet-stats.ts';

type WalletSettings = { primary_evm?: string; secondary_evm?: string; btc?: string; solana?: string };
type WatchWallet = { id: string; address: string };
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const hashPattern = /^0x[a-f0-9]{64}$/;
type Item = Parameters<typeof verifyPayment>[1] & { id: string; tx_hash: string | null; finalized_at?: number | null };
type Status = { eligibleUnits: number; pending: Item | null };
const reply = (data: object, status = 200) => Response.json(data, { status, headers });
const baseRpc: Rpc = async <T>(method: string, params: unknown[] = []) => {
  const response = await fetch(Deno.env.get('AUTOCASH_BASE_RPC_URL') || 'https://mainnet.base.org', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error('Base RPC unavailable');
  const data = await response.json() as { result?: T; error?: object };
  if (data.error || !('result' in data)) throw new Error('Base RPC unavailable');
  return data.result ?? null;
};
let walletCache: { key: string; until: number; data: Awaited<ReturnType<typeof readWalletStats>> } | undefined;
let walletRead: { key: string; data: ReturnType<typeof readWalletStats> } | undefined;
async function wallets(vaults: WatchWallet[]) {
  const key = JSON.stringify(vaults);
  if (walletCache?.key === key && Date.now() < walletCache.until) return walletCache.data;
  if (walletRead?.key === key) return walletRead.data;
  const data: ReturnType<typeof readWalletStats> = readWalletStats(vaults).then(result => {
    walletCache = { key, until: Date.now() + 30_000, data: result };
    return result;
  }).finally(() => {
    if (walletRead?.data === data) walletRead = undefined;
  });
  walletRead = { key, data };
  return data;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply({ message: 'Method not allowed.' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return reply({ message: 'Operator sign-in required.' }, 401);

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user }, error } = await db.auth.getUser(auth.slice(7));
    if (error || !user) return reply({ message: 'Operator sign-in required.' }, 401);
    const operator = await db.from('app_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operator.error || !operator.data) return reply({ message: 'Operator access required.' }, 403);
    const input = await req.json().catch(() => null);
    if (!input || typeof input.action !== 'string') return reply({ message: 'Invalid request.' }, 400);
    async function run<T>(p_action: string, p_args: object = {}) {
      const rpc = await db.rpc('autocash_game_ledger_v1', { p_action, p_args });
      if (rpc.error) throw new Error('Persistent ledger unavailable');
      return rpc.data as T;
    }
    // Owner-confirmed sweep destinations (sweep_destinations table, USDC on
    // Base only), lowercased. Empty when the table is not applied yet —
    // sweeps then fall back to the secondary wallet.
    async function confirmedSweepAddresses(): Promise<Set<string>> {
      const { data, error } = await db.from('sweep_destinations')
        .select('address').eq('confirmed_by_owner', true).eq('network', 'base').eq('asset', 'USDC');
      if (error || !data) return new Set<string>();
      const addresses = new Set<string>();
      for (const row of data as Array<{ address?: unknown }>) {
        if (typeof row.address !== 'string') continue;
        const address = row.address.trim().toLowerCase();
        if (validRecipient(address)) addresses.add(address);
      }
      return addresses;
    }
    const summary = () => run<{ verifiedOrdersCount: number; verifiedOrdersRevenueUsd: number }>('summary');
    if (input.action === 'revenue-score') return reply(await summary());
    const configured = await db.rpc('rise_vault_wallet_settings');
    if (configured.error) return reply({ message: 'Vault wallet settings are unavailable.' }, 503);
    const settings = configured.data as WalletSettings | null;
    if (!settings) return reply({ message: 'No owner treasury profile is configured.' }, 503);
    const primary = (settings.primary_evm ?? '').trim().toLowerCase();
    const secondary = (settings.secondary_evm ?? '').trim().toLowerCase();
    const btc = (settings.btc ?? '').trim().toLowerCase();
    const solana = (settings.solana ?? '').trim();
    const vaults = [
      { id: 'evm-primary', address: validRecipient(primary) ? primary : '' },
      { id: 'btc-segwit', address: /^bc1[a-z0-9]{11,87}$/.test(btc) ? btc : '' },
      { id: 'solana-squads', address: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(solana) ? solana : '' },
      { id: 'evm-secondary', address: validRecipient(secondary) ? secondary : '' },
    ].filter(vault => vault.address !== '');
    if (input.action === 'wallet-stats') {
      if (!vaults.length) return reply({ message: 'Treasury watch addresses are not configured.' }, 503);
      const [walletData, receipts] = await Promise.all([wallets(vaults), summary().catch(() => null)]);
      return reply({ ...walletData, ...(receipts ?? { verifiedOrdersCount: null, verifiedOrdersRevenueUsd: null }) });
    }
    if (!validRecipient(primary) || !validRecipient(secondary) || primary === secondary) {
      return reply({ message: 'Two distinct Base wallet addresses must be configured before invoice or sweep actions.' }, 503);
    }
    if (input.action === 'sweep-status') {
      return reply({ ...await run<Status>('sweep_status', { payer: primary }), from: primary, to: secondary, autoSweep: false });
    }
    if (input.action === 'issue') {
      const payer = typeof input.payer === 'string' ? input.payer.trim().toLowerCase() : '';
      const price = typeof input.price === 'string' && /^[0-9]{1,5}(?:\.[0-9]{1,2})?$/.test(input.price) ? Number(input.price) : NaN;
      const title = typeof input.title === 'string' ? input.title.trim().slice(0, 120) : '';
      if (!validRecipient(payer) || payer === primary || payer === secondary || !Number.isFinite(price) || price < 1 || !title) {
        return reply({ message: 'Enter a real external Base payer, a service description, and a price of at least $1.' }, 400);
      }
      const invoice = await run<Item>('issue', {
        id: crypto.randomUUID(), slug: 'operator-invoice', offer_title: title, price_cents: Math.round(price * 100),
        recipient: primary, payer, prospect_name: '', prospect_contact: '',
      });
      return reply({ id: invoice.id, recipient: invoice.recipient, amount: (invoice.amount / 1e6).toFixed(6) }, 201);
    }
    if (input.action === 'prepare') {
      const amount = typeof input.amount === 'string' ? sweepUnits(input.amount) : null;
      if (!amount) return reply({ message: 'Enter a positive USDC amount with up to six decimals.' }, 400);
      let recipient = secondary;
      if (typeof input.destinationId === 'string' && input.destinationId.trim() !== '') {
        const destinationId = input.destinationId.trim();
        if (!uuid.test(destinationId)) return reply({ message: 'Unknown or unconfirmed sweep destination.' }, 400);
        const { data: destination, error: destinationError } = await db.from('sweep_destinations')
          .select('address').eq('id', destinationId).maybeSingle();
        if (destinationError || !destination || typeof destination.address !== 'string') {
          return reply({ message: 'Unknown or unconfirmed sweep destination.' }, 400);
        }
        const address = destination.address.trim().toLowerCase();
        if (!(await confirmedSweepAddresses()).has(address)) {
          return reply({ message: 'Unknown or unconfirmed sweep destination.' }, 400);
        }
        recipient = address;
      }
      const [chain, balance] = await Promise.all([
        baseRpc<string>('eth_chainId'), baseRpc<string>('eth_call', [
          { to: BASE_USDC, data: '0x70a08231' + primary.slice(2).padStart(64, '0') }, 'latest',
        ]),
      ]);
      if (chain !== '0x2105' || !balance || !hashPattern.test(balance.toLowerCase())) {
        return reply({ message: 'Could not confirm the source wallet balance.' }, 503);
      }
      if (BigInt(balance) < BigInt(amount)) return reply({ message: 'Insufficient Base USDC in the source wallet.' }, 409);
      const pending = await run<Item | { error: string }>('prepare', { id: crypto.randomUUID(), payer: primary, recipient, amount });
      if ('error' in pending) return reply({ message: pending.error }, 409);
      return reply({
        pending,
        transaction: {
          from: primary, to: BASE_USDC, value: '0x0',
          data: '0xa9059cbb' + recipient.slice(2).padStart(64, '0') + amount.toString(16).padStart(64, '0'),
        },
      }, 201);
    }

    if (typeof input.id !== 'string' || !uuid.test(input.id)) return reply({ message: 'A valid record ID is required.' }, 400);
    if (input.action === 'cancel') {
      if (input.walletRejected !== true || !await run<boolean>('cancel', { id: input.id, payer: primary })) {
        return reply({ message: 'Only an unsigned, rejected request can be canceled.' }, 409);
      }
      return reply({ message: 'Unsigned request canceled.' });
    }
    if (!['settle', 'confirm'].includes(input.action)) return reply({ message: 'Unknown action.' }, 400);
    const hash = typeof input.txHash === 'string' ? normalizeHash(input.txHash) : '';
    if (!hashPattern.test(hash)) return reply({ message: 'Enter a valid Base transaction hash.' }, 400);
    const payout = input.action === 'confirm';
    const args = { id: input.id, payer: primary, hash };
    const item = await run<Item | null>(payout ? 'get_sweep' : 'invoice', args);
    if (!item) return reply({ message: 'Record not found.' }, 404);
    if (payout) {
      const sweepRecipients = new Set([secondary, ...(await confirmedSweepAddresses())]);
      if (item.payer !== primary || !sweepRecipients.has(item.recipient.toLowerCase())) {
        return reply({ message: 'That record does not match the owner treasury profile.' }, 409);
      }
    } else if (item.recipient !== primary) {
      return reply({ message: 'That record does not match the owner treasury profile.' }, 409);
    }
    if (item.tx_hash && item.tx_hash !== hash) return reply({ message: 'A different transaction is already associated with this record.' }, 409);
    if (payout ? item.finalized_at : item.tx_hash) return reply({ message: 'Already finalized.' });
    const failure = await verifyPayment(baseRpc, item, hash, payout ? [] : [primary, secondary]);
    if (failure && (!payout || failure !== AWAITING_FINALITY)) return reply({ message: failure }, 402);
    if (payout && !await run<boolean>('reserve', args)) return reply({ message: 'Transaction already associated.' }, 409);
    if (failure) return reply({ message: failure }, 402);
    if (!await run<boolean>(payout ? 'finish' : 'settle', args)) return reply({ message: 'Already claimed or unable to finalize.' }, 409);
    return reply({ message: payout ? 'Wallet sweep finalized and recorded.' : 'Checkout payment finalized and recorded.' });
  } catch {
    return reply({ message: 'Vault service unavailable. Keep the same transaction hash if already submitted.' }, 503);
  }
});
