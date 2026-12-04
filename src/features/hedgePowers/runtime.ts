import { hedgeLimits, summarizePortfolio, type HedgeScenarioInput } from '../hedge/model.ts';
import type { PowerResult } from '../xmen/types';
import { loadHedgeMarket, type HedgeMarketSnapshot } from './market.ts';
import type { HedgePower } from './types';

const unavailable = (power: HedgePower, summary: string): PowerResult => ({
  id: power.arena, state: 'unavailable', summary, details: [], observedAt: null, sources: [], signal: null,
});

function validScenario({ reductionPct, shockPct, costBps = 0 }: HedgeScenarioInput) {
  const within = (n: number, [min, max]: readonly [number, number]) => Number.isFinite(n) && n >= min && n <= max;
  return within(reductionPct, hedgeLimits.reductionPct) && within(shockPct, hedgeLimits.shockPct)
    && Number.isInteger(costBps) && within(costBps, hedgeLimits.costBps);
}

export function evaluateHedgePower(power: HedgePower, scenario: HedgeScenarioInput, market: HedgeMarketSnapshot, now = Date.now()): PowerResult {
  if (!validScenario(scenario)) return unavailable(power, 'Check the reduction, shock and conversion cost.');
  if (market.state !== 'verified') return unavailable(power, market.reason);
  const age = now - Date.parse(market.observedAt);
  if (!Number.isFinite(age) || age < 0 || age > 2 * 60 * 60_000) {
    return { ...unavailable(power, 'The latest paired market close is outside the two-hour freshness window.'),
      state: 'stale', observedAt: market.observedAt, sources: [...market.sources] };
  }
  const last = market.bars[market.bars.length - 1];
  if (!last || ![last.btc.close, last.eth.close].every(price => Number.isFinite(price) && price > 0)) {
    return unavailable(power, 'Both BTC and ETH need a positive USD close.');
  }
  const marks = [{ asset: 'BTC', priceUsd: last.btc.close }, { asset: 'ETH', priceUsd: last.eth.close }];
  const portfolio = summarizePortfolio(marks.map(({ asset, priceUsd }) => ({ asset, free: 50 / priceUsd, locked: 0 })), marks);
  if (!portfolio.complete) return unavailable(power, 'The two-asset reference portfolio could not be valued.');
  const reading = power.evaluate({ portfolio, scenario, market });
  const signal = reading.signal;
  const verified = signal !== null && Number.isSafeInteger(signal) && signal >= 0 && signal <= 1_000_000;
  return {
    id: power.arena, state: verified ? 'verified' : 'unavailable', summary: reading.value, details: [reading.detail],
    observedAt: market.observedAt, sources: [...market.sources], sourceUrls: [market.sourceUrls.btc, market.sourceUrls.eth],
    signal: verified ? signal : null,
  };
}

export async function runHedgePower(power: HedgePower, scenario: HedgeScenarioInput, signal?: AbortSignal): Promise<PowerResult> {
  if (!validScenario(scenario)) return unavailable(power, 'Check the reduction, shock and conversion cost.');
  try {
    const market = await loadHedgeMarket(signal);
    signal?.throwIfAborted();
    return evaluateHedgePower(power, scenario, market);
  } catch (error) {
    if (signal?.aborted) throw error;
    return unavailable(power, 'The market reading could not be calculated. Run again to request a new reading.');
  }
}
