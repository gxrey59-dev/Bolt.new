import { createSharedRead } from '../../lib/sharedRead.ts';

const sharePublic = createSharedRead<unknown>();
export const publicMarketBase = 'https://api.binance.us/api/v3/';

/** Public spot reads share an in-flight request without sending an operator session. */
export function publicMarketRead(path: string, signal?: AbortSignal): Promise<unknown> {
  const url = publicMarketBase + path;
  return sharePublic(url, async () => {
    const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw Error('Binance.US market data unavailable.');
    const data = await response.text();
    if (data.length > 2_000_000) throw Error('Binance.US market response was too large.');
    return JSON.parse(data) as unknown;
  }, signal);
}
