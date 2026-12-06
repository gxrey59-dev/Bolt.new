import { operatorFetch } from '@/lib/operatorAuth';

export const OWNER_POLYGON = '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098';
export interface SwarmWallet {
  address: string;
  chain: 'polygon';
  read_only: true;
}
export interface Balance { symbol: string; amount: string }
export interface Deposit { symbol: string; amount: string; hash: string; from: string; at: string }
export interface SwarmStatus {
  wallet: SwarmWallet | null;
  balances?: Balance[] | null;
  checkedAt?: string;
  source?: string;
  error?: string;
  deposits?: Deposit[] | null;
  depositsError?: string;
}

export async function callWallet(path: string, init?: RequestInit): Promise<SwarmStatus> {
  const res = await operatorFetch(`swarm-wallet/${path}`, init);
  const data = await res.json().catch(() => null) as (SwarmStatus & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `Swarm wallet returned HTTP ${res.status}.`);
  if (data.wallet !== null && (typeof data.wallet !== 'object' || typeof data.wallet.address !== 'string' || data.wallet.address.toLowerCase() !== OWNER_POLYGON.toLowerCase() || data.wallet.chain !== 'polygon' || data.wallet.read_only !== true)) {
    throw new Error('The swarm wallet response was malformed.');
  }
  return data;
}
