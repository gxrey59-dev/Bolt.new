import { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, Activity, Wallet } from 'lucide-react';
import type { Faction, Sweep } from '@/lib/types';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';
import { operatorFetch } from '@/lib/operatorAuth';

interface Props { factions: Faction[]; sweeps: Sweep[]; operator: boolean; }
export default function Header(props: Props) {
  const { operator } = props;
  const [balance, setBalance] = useState<number | null>(null);
  const [error, setError] = useState('');
  const controllerRef = useRef<AbortController>();
  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, []);
  const load = useCallback(async () => {
      if (!operator) {
        setBalance(null); setError('Operator sign-in required to view the exchange balance.');
        return;
      }
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await operatorFetch('binance-feed/account', { signal: controller.signal });
        if (!response.ok) throw new Error(`Account connection returned HTTP ${response.status}.`);
        const data = await response.json();
        if (data.error || !Array.isArray(data.balances)) throw new Error(data.error || 'Account response is incomplete.');
        // Coinbase cash: USD plus dollar stablecoins, free and on hold.
        const value = data.balances
          .filter((item: { asset: string }) => ['USD', 'USDC', 'USDT'].includes(item.asset))
          .reduce((sum: number, item: { free: string; locked: string }) => sum + Number(item.free) + Number(item.locked), 0);
        if (!Number.isFinite(value) || value < 0) throw new Error('Invalid account balance.');
        if (controllerRef.current === controller && !controller.signal.aborted) { setBalance(value); setError(''); }
      } catch (cause) {
        if (controllerRef.current === controller) {
          if (cause instanceof DOMException && cause.name === 'AbortError') {
            setError('Account connection timed out. Retrying…');
          } else {
            setBalance(null); setError(cause instanceof Error ? cause.message : 'Account connection unavailable.');
          }
        }
      } finally {
        clearTimeout(timeout);
      }
  }, [operator]);
  useEffect(() => {
    if (!operator) { controllerRef.current?.abort(); controllerRef.current = undefined; setBalance(null); setError('Sign in to view the exchange balance.'); }
  }, [operator]);
  useVisibilityPolling(load, 30_000, operator);
  return <header className="sticky top-0 z-50 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl">
    <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-6 py-4">
      <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400"><Crown className="h-5 w-5" /></div><div><h1 className="text-lg font-bold tracking-tight text-zinc-100">RISE Financial Vault</h1><p className="text-xs text-zinc-500">Command Center</p></div></div>
      <div className="flex flex-wrap items-center gap-4">
        <div title={error || 'Coinbase cash: free plus on-hold USD, USDC and USDT. Other assets are not included.'} className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-2"><Wallet className="h-4 w-4 text-amber-400" /><span className="font-mono text-sm font-semibold text-amber-400">{balance === null ? '—' : balance.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span><span className="text-[10px] text-cyan-400">USD</span></div>
        <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-2"><Activity className="h-4 w-4 text-cyan-400" /><span className="text-xs text-zinc-300">{!operator ? 'Viewer access' : balance === null ? 'Account unavailable' : 'Exchange connected'}</span></div>
        <a href="#overview" className="text-xs text-cyan-400 hover:text-cyan-200">Service overview</a>
      </div>
    </div>
  </header>;
}
