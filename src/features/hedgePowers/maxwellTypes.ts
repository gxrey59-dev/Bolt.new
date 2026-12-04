export type GateRule = { collateral_bps: number; participation_bps: number; fee_bps: number };
export type GateMarket = { mark_cents: number; adv_cents: number; buy_ceiling_cents: number };
export type GateOrder = { symbol: string; delta_units: number };
export const limitsForMetric = {
  stressed_loss_cents: 'max_stressed_loss_cents',
  gross_exposure_cents: 'max_gross_exposure_cents',
  largest_position_cents: 'max_position_cents',
  liquidity_days_x100: 'max_liquidity_days_x100',
  collateral_required_cents: 'max_collateral_required_cents',
} as const;
type Cap = (typeof limitsForMetric)[keyof typeof limitsForMetric];
export type GatePolicy = {
  version: string;
  max_age_seconds: number;
  allowed: string[];
  instruments: Record<string, GateRule>;
  scenarios: Record<string, Record<string, number>>;
  limits: Record<Cap | 'min_cash_cents' | 'min_available_collateral_cents', number>;
};
export type GateFrame = {
  request_id: string;
  as_of: string;
  snapshot: {
    observed_at: string;
    reconciled: boolean;
    cash_cents: number;
    positions: Record<string, number>;
    market: Record<string, GateMarket>;
  };
  pending: GateOrder[];
  proposal: { mode: 'standard' | 'reduce_only'; legs: GateOrder[] };
};
export type GateMetric = keyof typeof limitsForMetric | 'short_inventory_cents' | 'cash_floor_cents' | 'available_collateral_cents';
export type GateMetrics = Record<GateMetric, bigint>;
export type GateDecision = {
  request_id: string;
  as_of: string | null;
  policy_version: string;
  origin: 'FIXTURE' | 'CLIENT_REPLAY';
  action: 'ALLOW' | 'VETO' | 'UNWIND_ONLY';
  reasons: string[];
  baseline: GateMetrics | null;
  projected: GateMetrics | null;
};
