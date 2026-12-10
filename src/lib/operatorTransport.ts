import { createSharedRead } from './sharedRead.ts';

const shareRead = createSharedRead<Response>();
const recoverableReads = new Set([
  'binance-feed/config',
  'binance-feed/dashboard-data',
  'binance-feed/positions',
  'binance-feed/sprint-data',
]);
const accountReads = new Set(['binance-feed/account', 'binance-account/overview', 'exchange-balances/balances']);
const transientStatus = new Set([502, 503, 504]);
const readTimeoutMs = 20_000;

async function retryAfterPause(signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 250);
    signal.addEventListener('abort', finish, { once: true });
  });
  signal.throwIfAborted();
}

async function sharedRequest(url: string, init: RequestInit, headers: Headers, recoverable: boolean) {
  // One deadline covers the first fetch, the pause, the retry and the response body.
  const signal = AbortSignal.timeout(readTimeoutMs);
  const options: RequestInit = { ...init, headers, signal, cache: 'no-store' };
  if (!recoverable) return fetch(url, options);
  try {
    const response = await fetch(url, options);
    if (!transientStatus.has(response.status) || response.headers.has('Retry-After')) return response;
    void response.body?.cancel().catch(() => {});
  } catch (error) {
    if (!(error instanceof TypeError) || signal.aborted) throw error;
  }
  await retryAfterPause(signal);
  return fetch(url, options);
}

export async function fetchOperatorRequest(
  path: string, url: string, token: string, headers: Headers, init: RequestInit,
): Promise<Response> {
  const recoverable = recoverableReads.has(path);
  const plainRead = (init.method ?? 'GET').toUpperCase() === 'GET' && init.body == null && !init.headers;
  if (plainRead && (recoverable || accountReads.has(path))) {
    const response = await shareRead(token + ':' + path,
      () => sharedRequest(url, init, headers, recoverable), init.signal ?? undefined);
    return response.clone();
  }
  return fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(readTimeoutMs) });
}
