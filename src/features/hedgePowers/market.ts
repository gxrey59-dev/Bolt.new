import { parseSpotPrice } from '../hedge/hedgeReadbacks.ts';
import { coinbaseCandlePath, coinbaseCandlesAsKlines, publicMarketBase, publicMarketRead } from '../hedge/publicMarketRead.ts';

const hour = 3_600_000;
const count = 169; // 168 hourly close-to-close returns require 169 closed bars.
const source = 'Coinbase public spot · BTC/USD and ETH/USD';
const sources = Object.freeze(['Coinbase BTC-USD hourly spot candles', 'Coinbase ETH-USD hourly spot candles']);

export type SpotBar = Readonly<{ open: number; high: number; low: number; close: number; volume: number }>;
export type HedgeBar = Readonly<{ closeTime: number; btc: SpotBar; eth: SpotBar }>;
export type HedgeReturn = Readonly<{ closeTime: number; btc: number; eth: number }>;

type MarketStatistics = Readonly<{
  btcVariance: number;
  ethVariance: number;
  covariance: number;
  correlation: number | null;
  btcBetaToEth: number | null;
  ethBetaToBtc: number | null;
  equalWeightVolatility: number;
}>;

export type VerifiedHedgeMarket = Readonly<{
  state: 'verified';
  source: string;
  sources: readonly string[];
  sourceUrls: Readonly<{ btc: string; eth: string }>;
  observedAt: string;
  fetchedAt: string;
  intervalMs: number;
  bars: readonly HedgeBar[];
  returns: readonly HedgeReturn[];
  statistics: MarketStatistics;
}>;
export type HedgeMarketSnapshot = VerifiedHedgeMarket | Readonly<{
  state: 'unavailable'; source: string; fetchedAt: string; reason: string;
}>;

function closedHour(now: number) { return Math.floor(now / hour) * hour; }
function candlePath(symbol: 'BTCUSD' | 'ETHUSD', boundary: number) {
  return coinbaseCandlePath(symbol, 3600, boundary - count * hour, boundary - hour);
}
/** Coinbase rows adapted to kline shape, limited to the 169 closed hours ending at the boundary. */
export function coinbaseHourlyRows(raw: unknown, boundary: number): unknown[] | null {
  const rows = coinbaseCandlesAsKlines(raw, hour);
  return rows && rows.filter(row => {
    const opened = (row as number[])[0];
    return opened >= boundary - count * hour && opened < boundary;
  });
}
function unavailable(reason: string, now: number): HedgeMarketSnapshot {
  return Object.freeze({ state: 'unavailable', source, reason, fetchedAt: new Date(now).toISOString() });
}

function verifiedBars(rows: unknown, boundary: number): SpotBar[] | null {
  if (!Array.isArray(rows) || rows.length !== count) return null;
  const bars: SpotBar[] = [];
  for (const [index, row] of rows.entries()) {
    const start = boundary - (count - index) * hour;
    if (!Array.isArray(row) || row.length < 9 || row[0] !== start || row[6] !== start + hour - 1 ||
        !Number.isSafeInteger(row[8]) || row[8] <= 0) return null;
    const open = parseSpotPrice(row[1]);
    const high = parseSpotPrice(row[2]);
    const low = parseSpotPrice(row[3]);
    const close = parseSpotPrice(row[4]);
    const volume = parseSpotPrice(row[5]);
    if (open === null || high === null || low === null || close === null || volume === null ||
        high < Math.max(open, close) || low > Math.min(open, close)) return null;
    bars.push(Object.freeze({ open, high, low, close, volume }));
  }
  return bars;
}

function statistics(returns: HedgeReturn[]): MarketStatistics {
  const n = returns.length;
  const btcMean = returns.reduce((sum, pair) => sum + pair.btc, 0) / n;
  const ethMean = returns.reduce((sum, pair) => sum + pair.eth, 0) / n;
  let btcSquares = 0, ethSquares = 0, cross = 0, portfolioSquares = 0;
  for (const pair of returns) {
    const btc = pair.btc - btcMean;
    const eth = pair.eth - ethMean;
    btcSquares += btc * btc;
    ethSquares += eth * eth;
    cross += btc * eth;
    portfolioSquares += ((btc + eth) / 2) ** 2;
  }
  const btcVariance = btcSquares / (n - 1);
  const ethVariance = ethSquares / (n - 1);
  const covariance = cross / (n - 1);
  const denominator = Math.sqrt(btcVariance * ethVariance);
  return Object.freeze({ btcVariance, ethVariance, covariance,
    correlation: denominator > 0 ? Math.max(-1, Math.min(1, covariance / denominator)) : null,
    btcBetaToEth: ethVariance > 0 ? covariance / ethVariance : null,
    ethBetaToBtc: btcVariance > 0 ? covariance / btcVariance : null,
    equalWeightVolatility: Math.sqrt(portfolioSquares / (n - 1)),
  });
}

/** Both legs must describe the same 169 consecutive completed UTC hours through the latest close. */
export function verifyHedgeMarket(btcRows: unknown, ethRows: unknown, now: number): HedgeMarketSnapshot {
  const boundary = closedHour(now);
  const btc = verifiedBars(btcRows, boundary);
  const eth = verifiedBars(ethRows, boundary);
  if (!btc || !eth) {
    const failed = [!btc && 'BTC/USD', !eth && 'ETH/USD'].filter(Boolean).join(' and ');
    return unavailable(`${failed} needs 169 consecutive closed hourly bars through the latest UTC close, each with valid prices and trades.`, now);
  }
  const bars: HedgeBar[] = btc.map((bar, i) => Object.freeze({
    closeTime: boundary - (count - 1 - i) * hour, btc: bar, eth: eth[i],
  }));
  const returns = bars.slice(1).map((bar, i) => Object.freeze({
    closeTime: bar.closeTime, btc: bar.btc.close / bars[i].btc.close - 1, eth: bar.eth.close / bars[i].eth.close - 1,
  }));
  return Object.freeze({ state: 'verified', source, sources,
    sourceUrls: Object.freeze({ btc: publicMarketBase + candlePath('BTCUSD', boundary), eth: publicMarketBase + candlePath('ETHUSD', boundary) }),
    observedAt: new Date(boundary).toISOString(), fetchedAt: new Date(now).toISOString(), intervalMs: hour,
    bars: Object.freeze(bars), returns: Object.freeze(returns), statistics: statistics(returns),
  });
}

let latest: VerifiedHedgeMarket | undefined;
export async function loadHedgeMarket(signal?: AbortSignal): Promise<HedgeMarketSnapshot> {
  signal?.throwIfAborted();
  const boundary = closedHour(Date.now());
  if (latest && Date.parse(latest.observedAt) === boundary) return latest;
  try {
    const [btc, eth] = await Promise.all([
      publicMarketRead(candlePath('BTCUSD', boundary), signal), publicMarketRead(candlePath('ETHUSD', boundary), signal),
    ]);
    signal?.throwIfAborted();
    const snapshot = verifyHedgeMarket(coinbaseHourlyRows(btc, boundary), coinbaseHourlyRows(eth, boundary), Date.now());
    if (snapshot.state === 'verified') latest = snapshot;
    return snapshot;
  } catch {
    signal?.throwIfAborted();
    return unavailable('The public Coinbase spot market could not be read. Retry when the source is available.', Date.now());
  }
}
