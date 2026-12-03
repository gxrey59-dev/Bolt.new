import { useCallback, useEffect, useRef, useState } from 'react';
import { operatorFetch } from '@/lib/operatorAuth';
import { createSharedRead } from '@/lib/sharedRead';
import { supabase } from '@/lib/supabase';
import { normalizeBalances, type HedgeBalance } from './model';
import {
  hedgeAccountMaxAge, hedgeCandleMaxAge, hedgeChartSymbols, hedgeQuoteMaxAge, parseClosedDailyCandles, parseUsdReadback, selectHedgeRange,
  type HedgeChartSymbol, type HedgeMarketSnapshot, type HedgeQuoteSnapshot, type HedgeRange,
} from './hedgeReadbacks';

export { hedgeChartSymbols, hedgeRanges } from './hedgeReadbacks';
export type { HedgeChartSymbol, HedgeMarketPoint, HedgeRange } from './hedgeReadbacks';
export type HedgeAccountSnapshot = { balances: HedgeBalance[]; asOf: string };

type Readback<T> = { data: T | null; status: 'loading' | 'ready' | 'unavailable'; error: string | null };
type Source<T> = Readback<T> & { stale: boolean };
const loading = <T>(): Readback<T> => ({ data: null, status: 'loading', error: null });
const sharePublic = createSharedRead<unknown>();
const publicBase = 'https://api.binance.us/api/v3/';
class HedgeSessionDenied extends Error {}

async function publicRead(path: string, signal: AbortSignal): Promise<unknown> {
  const url = publicBase + path;
  return sharePublic(url, async () => {
    const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw Error('Binance.US market data unavailable.');
    const data = await response.text();
    if (data.length > 2_000_000) throw Error('Binance.US market response was too large.');
    return JSON.parse(data) as unknown;
  }, signal);
}

async function fetchVerifiedBalances(signal: AbortSignal): Promise<HedgeAccountSnapshot> {
  const res = await operatorFetch('binance-account/overview', { signal });
  if (res.status === 401 || res.status === 403) throw new HedgeSessionDenied('Sign in as an operator to read exchange balances.');
  if (!res.ok) throw Error('Exchange balances are unavailable. Check the Binance.US account connection.');
  const raw = await res.json();
  const balances = normalizeBalances(raw?.balances);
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
    setQuotes(prior => ({ ...prior, status: 'loading', error: null }));
    void fetchVerifiedBalances(AbortSignal.any([controller.signal, AbortSignal.timeout(22_000)])).then(data => {
      if (!sameAccount()) return;
      setAccount({ data, status: 'ready', error: null });
      setClock(Date.now());
    }).catch(error => {
      if (!sameAccount()) return;
      const message = error instanceof Error && /^(Sign in as an operator|Exchange balances are unavailable|Exchange balance readback)/.test(error.message)
        ? error.message : 'Exchange balances are unavailable. Check the Binance.US account connection.';
      setAccount(prior => ({ data: error instanceof HedgeSessionDenied ? null : prior.data, status: 'unavailable', error: message }));
    });
    void publicRead('ticker/24hr', controller.signal).then(raw => {
      const data = parseUsdReadback(raw, Date.now());
      if (!data) throw Error('No fresh USD market quotes were returned.');
      if (!active()) return;
      setQuotes({ data, status: 'ready', error: null });
      setClock(Date.now());
    }).catch(() => {
      if (active()) setQuotes(prior => ({ ...prior, status: 'unavailable', error: 'Fresh Binance.US USD market quotes are unavailable.' }));
    });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!hedgeChartSymbols.includes(symbol)) {
      setMarket({ symbol, readback: { data: null, status: 'unavailable', error: 'This Binance.US chart pair is not available.' } });
      return;
    }
    const cached = chartCache.current.get(symbol);
    if (cached?.revision === revision && Date.now() - cached.checkedAt < 5 * 60_000) {
      setMarket({ symbol, readback: { data: cached.data, status: 'ready', error: null } });
      return;
    }
    const controller = new AbortController();
    setMarket({ symbol, readback: { data: cached?.data ?? null, status: 'loading', error: null } });
    const query = new URLSearchParams({ symbol, interval: '1d', limit: '91' });
    void publicRead('klines?' + query, controller.signal).then(raw => {
      const now = Date.now();
      const data = parseClosedDailyCandles(raw, symbol, now);
      if (!data) throw Error('No verified daily closes were returned.');
      if (controller.signal.aborted) return;
      chartCache.current.set(symbol, { checkedAt: now, revision, data });
      setMarket({ symbol, readback: { data, status: 'ready', error: null } });
      setClock(now);
    }).catch(() => {
      if (!controller.signal.aborted) setMarket({ symbol, readback: { data: cached?.data ?? null, status: 'unavailable', error: 'Binance.US daily price history is unavailable for this pair.' } });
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
