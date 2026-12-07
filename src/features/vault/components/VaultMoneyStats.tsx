import { vaultCall } from '../api';
import { ManualRevenueSweep } from './ManualRevenueSweep';
import { SweepDestinationPicker } from './SweepDestinationPicker';
import { useEffect, useState } from 'react';

interface Wallet {
  id: string;
  address: string;
  estimatedUsd: number | null;
  assets: { network: string; symbol: string; quantity: number | null; estimatedUsd: number | null }[];
}
interface MoneyStats {
  observedAt: string;
  estimatedUsd: number | null;
  wallets: Wallet[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown) =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

function isMoneyStats(value: unknown): value is MoneyStats {
  return isRecord(value) && typeof value.observedAt === 'string' && Number.isFinite(Date.parse(value.observedAt)) &&
    isAmount(value.estimatedUsd) && Array.isArray(value.wallets) && value.wallets.every((wallet: unknown) =>
      isRecord(wallet) && typeof wallet.id === 'string' && typeof wallet.address === 'string' &&
      isAmount(wallet.estimatedUsd) && Array.isArray(wallet.assets) && wallet.assets.every((asset: unknown) =>
        isRecord(asset) && typeof asset.network === 'string' && typeof asset.symbol === 'string' &&
        isAmount(asset.quantity) && isAmount(asset.estimatedUsd)));
}

const names: Record<string, string> = {
  'evm-primary': 'Primary EVM',
  'evm-secondary': 'Secondary EVM',
  'btc-segwit': 'Bitcoin',
  'solana-squads': 'Solana',
};
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const amount = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 });
const dollars = (n: number | null) => n === null ? 'Unavailable' : usd.format(n);

export function VaultMoneyStats() {
  const [stats, setStats] = useState<MoneyStats | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    async function refresh() {
      try {
        const next = await vaultCall<unknown>('wallet-stats', {}, AbortSignal.any([abort.signal, AbortSignal.timeout(22_000)]));
        if (!isMoneyStats(next)) throw new Error('Malformed wallet stats');
        if (!stopped) { setStats(next); setUnavailable(false); }
      } catch {
        if (!stopped) { setStats(null); setUnavailable(true); }
      } finally {
        if (!stopped) timer = setTimeout(refresh, 20_000);
      }
    }
    void refresh();
    return () => { stopped = true; abort.abort(); clearTimeout(timer); };
  }, []);

  return (
    <section aria-label="Real money stats" className="space-y-4 border-b border-[#E5C17B]/14 pb-5">
      <div>
        <h2 className="text-sm font-semibold text-[#F5F1E6]">Real money stats</h2>
        <p className="mt-1 text-xs text-[#9AB0A4]">Read-only. Playing does not earn or move money.</p>
      </div>
      {!stats ? <p role="status" className="text-xs text-[#9AB0A4]">
        {unavailable ? 'Money stats unavailable. Retrying automatically.' : 'Checking the wallets…'}
      </p> : <>
        <div>
          <div className="text-xs text-[#9AB0A4]">Tracked wallet value</div>
          <div className="font-mono text-xl text-[#E5C17B]">{dollars(stats.estimatedUsd)}</div>
          <div className="text-xs text-[#9AB0A4]">Estimate · not revenue</div>
        </div>
        <div className="space-y-2">
          {stats.wallets.map(wallet => (
            <details key={wallet.id} className="rounded-lg border border-[#E5C17B]/16 px-2 py-1.5 text-xs">
              <summary className="cursor-pointer text-[#E4ECE7]">
                {names[wallet.id] ?? wallet.id} · {dollars(wallet.estimatedUsd)}
              </summary>
              <code className="mt-1 block break-all text-[10px] text-[#9AB0A4]">{wallet.address}</code>
              <ul className="mt-1 space-y-0.5 text-[#C2D1C8]">
                {wallet.assets.map(asset => (
                  <li key={asset.network + asset.symbol}>
                    {asset.network} · {asset.quantity === null ? 'Unavailable' : amount.format(asset.quantity) + ' ' + asset.symbol}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
        <p className="text-[10px] text-[#9AB0A4]">
          Supported holdings only. Checked {new Date(stats.observedAt).toLocaleTimeString()}.
        </p>
      </>}
      <ManualRevenueSweep />
      <SweepDestinationPicker />
    </section>
  );
}
