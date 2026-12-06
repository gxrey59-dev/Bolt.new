import { useCallback, useEffect, useState } from 'react';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import { callWallet, type SwarmStatus, OWNER_POLYGON } from '@/lib/swarmWallet';
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  HeartPulse,
  ShieldCheck,
  Wallet,
} from 'lucide-react';

const DEFAULT_WALLET = OWNER_POLYGON;
const AAVE_PROVIDER = '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb';
const POLYGON_CHAIN_ID = 137n;
const POLL_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 7_000;
const RPC_ENDPOINTS = [
  'https://gateway.tenderly.co/public/polygon',
  'https://api.zan.top/polygon-mainnet',
  'https://polygon-bor-rpc.publicnode.com',
  'https://1rpc.io/matic',
  'https://polygon.drpc.org',
  'https://polygon.api.onfinality.io/public',
];

type ChainBalance = { chain: string; nativeSymbol: string; chainId: bigint; endpoints: string[]; balance: string | null; error: string | null };
const CHAINS: Omit<ChainBalance, 'balance' | 'error'>[] = [
  { chain: 'Polygon', nativeSymbol: 'POL', chainId: 137n, endpoints: RPC_ENDPOINTS },
  { chain: 'Ethereum', nativeSymbol: 'ETH', chainId: 1n, endpoints: ['https://gateway.tenderly.co/public/mainnet', 'https://ethereum-rpc.publicnode.com', 'https://cloudflare-eth.com'] },
  { chain: 'Arbitrum', nativeSymbol: 'ETH', chainId: 42161n, endpoints: ['https://gateway.tenderly.co/public/arbitrum', 'https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'] },
  { chain: 'Optimism', nativeSymbol: 'ETH', chainId: 10n, endpoints: ['https://gateway.tenderly.co/public/optimism', 'https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'] },
  { chain: 'Base', nativeSymbol: 'ETH', chainId: 8453n, endpoints: ['https://gateway.tenderly.co/public/base', 'https://mainnet.base.org', 'https://base-rpc.publicnode.com'] },
];

type Snapshot = {
  block: string;
  checkedAt: string;
  pool: string;
  nativeBalance: string;
  collateral: string;
  debt: string;
  health: string;
  currency: string;
  source: string;
};

function quantity(value: unknown): bigint {
  if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value)) {
    throw new Error('The RPC returned an invalid hexadecimal value.');
  }
  return BigInt(value);
}

function decimal(value: bigint, scale: bigint, places = 6): string {
  if (scale <= 0n) throw new Error('Aave returned an invalid currency unit.');
  const fraction = ((value % scale) * 10n ** BigInt(places) / scale)
    .toString()
    .padStart(places, '0')
    .replace(/0+$/, '');
  return `${value / scale}${fraction ? `.${fraction}` : ''}`;
}

function decodeAddress(value: unknown): string {
  if (typeof value !== 'string' || !/^0x0{24}[0-9a-f]{40}$/i.test(value)) {
    throw new Error('Aave returned an invalid contract address.');
  }
  const address = `0x${value.slice(-40)}`;
  if (/^0x0{40}$/i.test(address)) throw new Error('The requested Aave contract is not configured.');
  return address;
}

type Rpc = (method: string, params: unknown[], signal: AbortSignal) => Promise<unknown>;

async function endpointRpc(endpoint: string, method: string, params: unknown[], outerSignal: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (outerSignal.aborted) throw outerSignal.reason;
  outerSignal.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json() as { id?: unknown; result?: unknown; error?: { message?: string } };
    if (body.error) throw new Error(body.error.message || 'RPC request rejected');
    if (body.id !== 1 || !Object.prototype.hasOwnProperty.call(body, 'result')) {
      throw new Error('Malformed JSON-RPC response');
    }
    return body.result;
  } finally {
    window.clearTimeout(timeout);
    outerSignal.removeEventListener('abort', abort);
  }
}

function rpcFor(endpoint: string): Rpc {
  return (method, params, signal) => endpointRpc(endpoint, method, params, signal);
}

async function requireFreshBlock(request: Rpc, chainId: bigint, chain: string, signal: AbortSignal): Promise<string> {
  const [actualChain, result] = await Promise.all([request('eth_chainId', [], signal), request('eth_getBlockByNumber', ['latest', false], signal)]);
  if (quantity(actualChain) !== chainId) throw new Error(`This provider is not connected to ${chain}.`);
  const blockInfo = result as { timestamp?: unknown; number?: unknown } | null;
  if (!blockInfo) throw new Error(`${chain} did not return a block.`);
  const blockTime = Number(quantity(blockInfo.timestamp)) * 1000;
  if (Date.now() - blockTime > 180_000 || blockTime - Date.now() > 30_000) {
    throw new Error(`${chain} returned a stale block.`);
  }
  return `0x${quantity(blockInfo.number).toString(16)}`;
}

async function readAavePosition(wallet: string, signal: AbortSignal): Promise<Snapshot> {
  const failures: string[] = [];
  for (const endpoint of RPC_ENDPOINTS) {
    if (signal.aborted) throw signal.reason;
    try {
      const request = rpcFor(endpoint);
      const block = await requireFreshBlock(request, POLYGON_CHAIN_ID, 'Polygon', signal);
      const call = (to: string, data: string) => request('eth_call', [{ to, data }, block], signal);
      const [pool, oracle] = (await Promise.all([call(AAVE_PROVIDER, '0x026b1d5f'), call(AAVE_PROVIDER, '0xfca513a8')])).map(decodeAddress);
      const [account, balance, unit, base] = await Promise.all([
        call(pool, `0xbf92857c${wallet.slice(2).toLowerCase().padStart(64, '0')}`),
        request('eth_getBalance', [wallet, block], signal),
        call(oracle, '0x8c89b64f'),
        call(oracle, '0xe19f4700'),
      ]);
      if (typeof account !== 'string' || !/^0x[0-9a-f]{384}$/i.test(account)) {
        throw new Error('Aave returned an invalid account snapshot.');
      }
      if (typeof base !== 'string' || !/^0x[0-9a-f]{64}$/i.test(base)) {
        throw new Error('Aave returned an invalid oracle currency.');
      }
      const values = Array.from({ length: 6 }, (_, index) => BigInt(`0x${account.slice(2 + index * 64, 66 + index * 64)}`));
      return {
        block,
        checkedAt: new Date().toISOString(),
        pool,
        nativeBalance: decimal(quantity(balance), 10n ** 18n),
        collateral: decimal(values[0], quantity(unit), 2),
        debt: decimal(values[1], quantity(unit), 2),
        health: values[1] === 0n ? 'No debt' : decimal(values[5], 10n ** 18n, 4),
        currency: quantity(base) === 0n ? 'USD' : decodeAddress(base),
        source: new URL(endpoint).host,
      };
    } catch (error) {
      failures.push(error instanceof Error ? error.message : 'Unknown RPC failure');
    }
  }
  throw new Error(`Polygon providers are unavailable. Last response: ${failures[failures.length - 1] || 'none'}`);
}

async function readNativeBalance(config: Omit<ChainBalance, 'balance' | 'error'>, wallet: string, signal: AbortSignal): Promise<string> {
  const failures: string[] = [];
  for (const endpoint of config.endpoints) {
    if (signal.aborted) throw signal.reason;
    try {
      const request = rpcFor(endpoint);
      const block = await requireFreshBlock(request, config.chainId, config.chain, signal);
      const balance = await request('eth_getBalance', [wallet, block], signal);
      return decimal(quantity(balance), 10n ** 18n);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : 'Unknown RPC failure');
    }
  }
  throw new Error(failures[failures.length - 1] || 'No provider responded');
}

export default function DeFiSwarmPanel() {
  const [status, setStatus] = useState<SwarmStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [aave, setAave] = useState<Snapshot | null>(null);
  const [aaveError, setAaveError] = useState('');
  const [chainBalances, setChainBalances] = useState<ChainBalance[]>(CHAINS.map(config => ({ ...config, balance: null, error: null })));
  const [expanded, setExpanded] = useState<'wallet' | 'aave' | 'balances' | null>('wallet');

  const pullStatus = useCallback(async () => {
    try {
      const next = await callWallet('status?history=1', { signal: AbortSignal.timeout(12_000) });
      setStatus(next);
      setStatusError('');
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : 'Swarm wallet status unavailable.');
    }
  }, []);

  useVisibilityPolling(pullStatus, POLL_INTERVAL_MS);

  const walletAddress = status?.wallet?.address ?? null;

  useEffect(() => {
    if (!walletAddress || expanded !== 'aave') return;
    let disposed = false;
    let controller: AbortController | undefined;

    const poll = async () => {
      controller = new AbortController();
      try {
        const next = await readAavePosition(walletAddress, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]));
        if (disposed) return;
        setAave(next);
        setAaveError('');
      } catch (cause) {
        if (!disposed && (!(cause instanceof DOMException) || cause.name !== 'AbortError')) {
          setAaveError(cause instanceof Error ? cause.message : 'The on-chain check failed.');
        }
      } finally {
        if (!disposed) setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    };

    void poll();
    return () => {
      disposed = true;
      controller?.abort();
    };
  }, [walletAddress, expanded]);

  useEffect(() => {
    if (!walletAddress || expanded !== 'balances') return;
    let disposed = false;
    let controller: AbortController | undefined;

    const poll = async () => {
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
      const results = await Promise.allSettled(CHAINS.map(config => readNativeBalance(config, walletAddress, signal)));
      if (disposed) return;
      setChainBalances(previous => previous.map((entry, index) => {
        const result = results[index];
        return result.status === 'fulfilled'
          ? { ...entry, balance: result.value, error: null }
          : { ...entry, balance: entry.balance, error: result.reason instanceof Error ? result.reason.message : 'Check failed' };
      }));
      setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };

    void poll();
    return () => {
      disposed = true;
      controller?.abort();
    };
  }, [walletAddress, expanded]);

  const wallet = status?.wallet ?? null;
  const hasPosition = aave && (Number(aave.collateral) > 0 || Number(aave.debt) > 0);
  const explorer = `https://polygonscan.com/address/${walletAddress ?? DEFAULT_WALLET}`;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <ShieldCheck className="h-5 w-5 text-cyan-400" />
        <h2 className="text-lg font-bold text-zinc-100">Swarm Wallet Monitor</h2>
        <span className={`rounded-full px-3 py-1 text-[11px] font-bold ${statusError ? 'bg-red-500/15 text-red-300' : wallet ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'}`}>
          {statusError ? 'STATUS UNAVAILABLE' : wallet ? 'LIVE ON-CHAIN DATA' : 'NO WALLET CONFIGURED'}
        </span>
        <a href={explorer} target="_blank" rel="noopener noreferrer" className="ml-auto flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-200">
          <ExternalLink className="h-3.5 w-3.5" /> PolygonScan
        </a>
      </div>

      {statusError && (
        <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-300">
          Wallet status: {statusError} The on-chain readers below keep working with the last known address.
        </div>
      )}

      {!wallet && !statusError && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-5 text-sm text-amber-200">
          No approved Polygon wallet is configured. No wallet will be created automatically.
        </div>
      )}

      {wallet && (
        <>
          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
            <button aria-expanded={expanded === 'wallet'} onClick={() => setExpanded(expanded === 'wallet' ? null : 'wallet')} className="flex w-full items-center gap-4 p-5 text-left">
              {expanded === 'wallet' ? <ChevronDown className="h-4 w-4 text-zinc-500" /> : <ChevronRight className="h-4 w-4 text-zinc-500" />}
              <Wallet className="h-5 w-5 text-cyan-400" />
              <div className="flex-1">
                <h3 className="text-sm font-bold text-zinc-200">Owner Polygon wallet</h3>
                <p className="break-all font-mono text-[11px] text-zinc-500">{wallet.address}</p>
              </div>
              <span className="text-xs text-zinc-400">Read-only</span>
            </button>
            {expanded === 'wallet' && (
              <p className="border-t border-zinc-800 p-5 text-xs text-zinc-400">
                Only the approved owner Polygon address is monitored here. This panel never signs or moves funds.
              </p>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
            <button aria-expanded={expanded === 'aave'} onClick={() => setExpanded(expanded === 'aave' ? null : 'aave')} className="flex w-full items-center gap-4 p-5 text-left">
              {expanded === 'aave' ? <ChevronDown className="h-4 w-4 text-zinc-500" /> : <ChevronRight className="h-4 w-4 text-zinc-500" />}
              <HeartPulse className="h-5 w-5 text-cyan-400" />
              <div className="flex-1">
                <h3 className="text-sm font-bold text-zinc-200">Aave V3 position</h3>
                <p className="text-[11px] text-zinc-500">Read directly from Polygon mainnet · block {aave?.block ?? '…'}</p>
              </div>
              <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${aaveError ? 'bg-red-500/15 text-red-300' : aave ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'}`}>
                {aaveError ? 'UNAVAILABLE' : aave ? 'VERIFIED' : expanded === 'aave' ? 'CHECKING' : 'ON DEMAND'}
              </span>
            </button>
            {expanded === 'aave' && (
              <div className="space-y-3 border-t border-zinc-800 p-5 text-xs text-zinc-400">
                {aaveError && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-red-300">{aaveError}</p>}
                {aave && !hasPosition && <p className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-zinc-300">No open lending position. The wallet holds {aave.nativeBalance} POL and has no Aave collateral or debt.</p>}
                {aave && hasPosition && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div><p className="text-[10px] uppercase tracking-wider text-zinc-500">Collateral</p><p className="mt-1 font-mono text-zinc-200">{aave.collateral} {aave.currency}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wider text-zinc-500">Debt</p><p className="mt-1 font-mono text-zinc-200">{aave.debt} {aave.currency}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wider text-zinc-500">Health factor</p><p className="mt-1 font-mono text-zinc-200">{aave.health}</p></div>
                  </div>
                )}
                {aave && <p className="break-all text-zinc-500">Pool {aave.pool} · verified via {aave.source} at {new Date(aave.checkedAt).toLocaleTimeString()}</p>}
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
            <button aria-expanded={expanded === 'balances'} onClick={() => setExpanded(expanded === 'balances' ? null : 'balances')} className="flex w-full items-center gap-4 p-5 text-left">
              {expanded === 'balances' ? <ChevronDown className="h-4 w-4 text-zinc-500" /> : <ChevronRight className="h-4 w-4 text-zinc-500" />}
              <ArrowDownToLine className="h-5 w-5 text-cyan-400" />
              <div className="flex-1">
                <h3 className="text-sm font-bold text-zinc-200">Native balances by chain</h3>
                <p className="text-[11px] text-zinc-500">Live wallet balance on each connected chain</p>
              </div>
            </button>
            {expanded === 'balances' && (
              <div className="grid grid-cols-1 gap-3 border-t border-zinc-800 p-5 sm:grid-cols-2 lg:grid-cols-3">
                {chainBalances.map(entry => (
                  <div key={entry.chain} className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">{entry.chain}</p>
                    <p className="mt-1 font-mono text-sm text-zinc-200">{entry.balance !== null ? `${entry.balance} ${entry.nativeSymbol}` : '…'}</p>
                    {entry.error && <p className="mt-1 text-[10px] text-amber-300">{entry.error}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-xs text-zinc-500">
            Everything on this panel is read from PolygonScan's records and public RPC nodes at verified recent blocks — no seeded or simulated values. Managed-wallet sweeps are retired. Use Revenue Sweep for eligible Base revenue.
          </p>
        </>
      )}
    </section>
  );
}
