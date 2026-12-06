import type { HedgePortfolio, HedgeScenarioInput } from '../hedge/model';
import type { PowerId } from '../xmen/types';
import type { HedgeMarketSnapshot } from './market';

export type HedgePowerFamily = 'phantom' | 'geometry' | 'maxwell' | 'glass';

export interface HedgeContext {
  market: Extract<HedgeMarketSnapshot, {state: 'verified'}>;
  portfolio: HedgePortfolio;
  scenario: HedgeScenarioInput;
}

export interface HedgeReading {
  value: string;
  detail: string;
  signal: number | null;
}

export interface HedgePower {
  id: string;
  name: string;
  basis: string;
  hedgeTerm: string;
  source: string;
  arena: PowerId;
  evaluate: (context: HedgeContext) => HedgeReading;
}
