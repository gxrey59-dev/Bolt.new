import { BASE_USDC } from './payment-proof.ts';

type Fetch = typeof fetch;
type Asset = { network: string; symbol: string; quantity: number | null; estimatedUsd: number | null };
type Vault = { id: string; address: string };
const evm = [
  ['Ethereum', 'ETH', 'https://ethereum-rpc.publicnode.com'],
  ['Base', 'ETH', 'https://mainnet.base.org'],
  ['Arbitrum', 'ETH', 'https://arbitrum-one-rpc.publicnode.com'],
  ['BNB Chain', 'BNB', 'https://bsc-rpc.publicnode.com'],
  ['Polygon', 'POL', 'https://polygon-bor-rpc.publicnode.com'],
] as const;

async function json(fetcher: Fetch, url: string, init?: RequestInit) {
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Provider unavailable');
  return response.json();
}
async function rpc(fetcher: Fetch, url: string, method: string, params: unknown[]) {
  const body = await json(fetcher, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!body || body.error || body.result == null) throw new Error('RPC unavailable');
  return body.result;
}
function tokenUnits(raw: unknown, decimals: number) {
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]+$/.test(raw)) throw new Error('No quantity');
  const units = Number(BigInt(raw)) / 10 ** decimals;
  if (!Number.isFinite(units)) throw new Error('Invalid quantity');
  return units;
}
function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export async function readWalletStats(vaults: Vault[], fetcher: Fetch = fetch) {
  const prices = new Map<string, Promise<number>>();
  function price(symbol: string) {
    if (!prices.has(symbol)) {
      prices.set(symbol, json(fetcher, `https://api.coinbase.com/v2/prices/${symbol}-USD/spot`).then(payload => {
        const value = Number(payload?.data?.amount);
        if (!Number.isFinite(value) || value <= 0) throw new Error('No current quote');
        return value;
      }));
    }
    return prices.get(symbol)!;
  }
  async function asset(network: string, symbol: string, lookup: () => Promise<number>): Promise<Asset> {
    let quantity: number;
    try { quantity = await lookup(); }
    catch { return { network, symbol, quantity: null, estimatedUsd: null }; }
    let estimatedUsd: number | null = null;
    if (quantity === 0) estimatedUsd = 0;
    else {
      try {
        const value = quantity * await price(symbol);
        if (Number.isFinite(value)) estimatedUsd = value;
      } catch { /* A missing USD quote isn't a zero asset value. */ }
    }
    return { network, symbol, quantity, estimatedUsd };
  }
  const wallets = await Promise.all(vaults.map(async vault => {
    let assets: Asset[];
    if (vault.id === 'btc-segwit') {
      assets = [await asset('Bitcoin', 'BTC', () => Promise.any([
        'https://mempool.space/api/address/', 'https://blockstream.info/api/address/',
      ].map(async endpoint => {
        const { chain_stats: stats } = await json(fetcher, endpoint + vault.address);
        if (!nonnegativeInteger(stats?.funded_txo_sum) || !nonnegativeInteger(stats?.spent_txo_sum) ||
            stats.spent_txo_sum > stats.funded_txo_sum) throw new Error('No confirmed balance');
        return (stats.funded_txo_sum - stats.spent_txo_sum) / 1e8;
      })))];
    } else if (vault.id === 'solana-squads') {
      assets = [await asset('Solana', 'SOL', () => Promise.any([
        'https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com',
      ].map(async endpoint => {
        const result = await rpc(fetcher, endpoint, 'getBalance', [vault.address, { commitment: 'finalized' }]);
        if (!nonnegativeInteger(result?.value)) throw new Error('No finalized balance');
        return result.value / 1e9;
      })))];
    } else {
      const evmAddress = vault.address.toLowerCase();
      const padded = evmAddress.slice(2).padStart(64, '0');
      assets = await Promise.all([
        ...evm.map(([network, symbol, endpoint]) => asset(network, symbol, async () =>
          tokenUnits(await rpc(fetcher, endpoint, 'eth_getBalance', [evmAddress, 'latest']), 18))),
        asset('Base', 'USDC', async () => tokenUnits(await rpc(fetcher, 'https://mainnet.base.org', 'eth_call', [
          { to: BASE_USDC, data: `0x70a08231${padded}` }, 'latest',
        ]), 6)),
      ]);
    }
    const complete = assets.every(a => a.estimatedUsd !== null);
    return {
      ...vault, assets,
      estimatedUsd: complete ? assets.reduce((sum, a) => sum + (a.estimatedUsd ?? 0), 0) : null,
    };
  }));
  return {
    observedAt: new Date().toISOString(),
    wallets,
    estimatedUsd: wallets.every(w => w.estimatedUsd !== null)
      ? wallets.reduce((sum, w) => sum + (w.estimatedUsd ?? 0), 0)
      : null,
  };
}
