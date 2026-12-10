import { useCallback, useEffect, useRef, useState } from 'react';
import { operatorFetch } from '@/lib/operatorAuth';
import { coinbaseCandlePath, coinbaseCandlesAsKlines, publicMarketRead, readCoinbaseQuotes } from './publicMarketRead';
import { supabase } from '@/lib/supabase';
import { normalizeBalances, type HedgeBalance } from './model';
import { coinbaseBalancesAsHedge } from './coinbaseBalances';
import {
  hedgeAccountMaxAge, hedgeCandleMaxAge, hedgeChartSymbols, hedgeDayMs, hedgeQuoteMaxAge, parseClosedDailyCandles, parseUsdReadback, selectHedgeRange,
  type HedgeChartSymbol, type HedgeMarketSnapshot, type HedgeQuoteSnapshot, type HedgeRange,
} from './hedgeReadbacks';

export { hedgeChartSymbols, hedgeRanges } from './hedgeReadbacks';
export type { HedgeChartSymbol, HedgeMarketPoint, HedgeRange } from './hedgeReadbacks';
export type HedgeAccountSnapshot = { balances: HedgeBalance[]; asOf: string };

type Readback<T> = { data: T | null; status: 'loading' | 'ready' | 'unavailable'; error: string | null };
type Source<T> = Readback<T> & { stale: boolean };
const loading = <T>(): Readback<T> => ({ data: null, status: 'loading', error: null });
class HedgeSessionDenied extends Error {}

async function fetchVerifiedBalances(signal: AbortSignal): Promise<HedgeAccountSnapshot> {
  const res = await operatorFetch('exchange-balances/balances', { signal });
  if (res.status === 401 || res.status === 403) throw new HedgeSessionDenied('Sign in as an operator to read exchange balances.');
  if (!res.ok) throw Error('Exchange balances are unavailable. Check the Coinbase account connection.');
  const raw = await res.json();
  const balances = normalizeBalances(coinbaseBalancesAsHedge(raw));
  const asOf = typeof raw?.fetchedAt === 'string' ? Date.parse(raw.fetchedAt) : NaN;
  if (raw?.ok !== true || balances === null || !Number.isFinite(asOf) || asOf > Date.now() + 60_000) {
    throw Error('Exchange balance readback could not be verified.');
  }
  return { balances, asOf: new Date(asOf).toISOString() };
}

function withFreshness<T extends { asOf: string }>(source: Readback<T>, now: number, maxAge: number): Source<T> {
  return { ...source, stale: source.data !== null && (source.status !== 'ready' || now - Date.parse(source.data.asOf) > maxAge) };
}

export function useHedgeData(symbol: HedgeChartSymbol, range: HedgeRange) {
  const [revision, setRevision] = useState(0);
  const [account, setAccount] = useState<Readback<HedgeAccountSnapshot>>(loading);
  const [quotes, setQuotes] = useState<Readback<HedgeQuoteSnapshot>>(loading);
  const [market, setMarket] = useState<{ symbol: HedgeChartSymbol; readback: Readback<HedgeMarketSnapshot> }>(() => ({ symbol, readback: loading() }));
  const [clock, setClock] = useState(Date.now);
  const chartCache = useRef(new Map<HedgeChartSymbol, { checkedAt: number; revision: number; data: HedgeMarketSnapshot }>());
  const accountOwner = useRef<string | null>();
  const authRevision = useRef(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      const changed = accountOwner.current !== undefined && accountOwner.current !== next;
      accountOwner.current = next;
      if (changed) {
        authRevision.current++;
        setAccount(loading());
        refresh();
      }
    });
    return () => subscription.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    const tick = () => setClock(Date.now());
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const active = () => !controller.signal.aborted;
    const accountRevision = authRevision.current;
    const sameAccount = () => active() && accountRevision === authRevision.current;
    setAccount(prior => ({ ...prior, status: 'loading', error: null }));
    void fetchVerifiedBalances(AbortSignal.any([controller.signal, AbortSignal.timeout(22_000)])).then(data => {
      if (!sameAccount()) return;
      setAccount({ data, status: 'ready', error: null });
      setClock(Date.now());
    }).catch(error => {
      if (!sameAccount()) return;
      const message = error instanceof Error && /^(Sign in as an operator|Exchange balances are unavailable|Exchange balance readback)/.test(error.message)
        ? error.message : 'Exchange balances are unavailable. Check the Coinbase account connection.';
      setAccount(prior => ({ data: error instanceof HedgeSessionDenied ? null : prior.data, status: 'unavailable', error: message }));
    });
    return () => controller.abort();
  }, [revision]);

  // Quote the chart pairs plus any other held asset; Coinbase has no all-pairs 24 h ticker.
  // Only assets outside the chart set change the key, so loading balances does not re-read the same quotes.
  const chartAssets = hedgeChartSymbols.map(symbol => symbol.replace(/USD$/, ''));
  const heldAssets = account.data?.balances.map(balance => balance.asset)
    .filter(asset => asset !== 'USD' && !chartAssets.includes(asset)).sort().join(',') ?? '';
  useEffect(() => {
    const controller = new AbortController();
    setQuotes(prior => ({ ...prior, status: 'loading', error: null }));
    const assets = [...hedgeChartSymbols.map(symbol => symbol.replace(/USD$/, '')), ...heldAssets.split(',').filter(Boolean)];
    void readCoinbaseQuotes(assets, controller.signal).then(rows => {
      const data = parseUsdReadback(rows, Date.now());
      if (!data) throw Error('No fresh USD market quotes were returned.');
      if (controller.signal.aborted) return;
      setQuotes({ data, status: 'ready', error: null });
      setClock(Date.now());
    }).catch(() => {
      if (!controller.signal.aborted) setQuotes(prior => ({ ...prior, status: 'unavailable', error: 'Fresh Coinbase USD market quotes are unavailable.' }));
    });
    return () => controller.abort();
  }, [revision, heldAssets]);

  useEffect(() => {
    if (!hedgeChartSymbols.includes(symbol)) {
      setMarket({ symbol, readback: { data: null, status: 'unavailable', error: 'This Coinbase chart pair is not available.' } });
      return;
    }
    const cached = chartCache.current.get(symbol);
    if (cached?.revision === revision && Date.now() - cached.checkedAt < 5 * 60_000) {
      setMarket({ symbol, readback: { data: cached.data, status: 'ready', error: null } });
      return;
    }
    const controller = new AbortController();
    setMarket({ symbol, readback: { data: cached?.data ?? null, status: 'loading', error: null } });
    const today = Math.floor(Date.now() / hedgeDayMs) * hedgeDayMs;
    void publicMarketRead(coinbaseCandlePath(symbol, 86_400, today - 90 * hedgeDayMs, today), controller.signal).then(raw => {
      const now = Date.now();
      const data = parseClosedDailyCandles(coinbaseCandlesAsKlines(raw, hedgeDayMs), symbol, now);
      if (!data) throw Error('No verified daily closes were returned.');
      if (controller.signal.aborted) return;
      chartCache.current.set(symbol, { checkedAt: now, revision, data });
      setMarket({ symbol, readback: { data, status: 'ready', error: null } });
      setClock(now);
    }).catch(() => {
      if (!controller.signal.aborted) setMarket({ symbol, readback: { data: cached?.data ?? null, status: 'unavailable', error: 'Coinbase daily price history is unavailable for this pair.' } });
    });
    return () => controller.abort();
  }, [revision, symbol]);

  const chart = market.symbol === symbol ? market.readback : loading<HedgeMarketSnapshot>();
  const selected = chart.data ? selectHedgeRange(chart.data, range, clock) : null;
  return {
    account: withFreshness(account, clock, hedgeAccountMaxAge),
    quotes: withFreshness(quotes, clock, hedgeQuoteMaxAge),
    market: withFreshness({ ...chart, data: selected }, clock, hedgeCandleMaxAge),
    refresh,
  };
}
