import type { GateFrame, GatePolicy } from './maxwellTypes.ts';

// The policy and cases are the original Daemon Capital fixture.v1 replay inputs.
export const MAXWELL_POLICY: GatePolicy = {
  "version": "fixture.v1",
  "max_age_seconds": 30,
  "allowed": ["LIQ", "THIN"],
  "instruments": {
    "LIQ": {"collateral_bps": 1000, "participation_bps": 1000, "fee_bps": 10},
    "THIN": {"collateral_bps": 2000, "participation_bps": 1000, "fee_bps": 10}
  },
  "scenarios": {
    "broad_drop": {"LIQ": -1200, "THIN": -2200},
    "thin_market_drop": {"LIQ": -200, "THIN": -4500}
  },
  "limits": {
    "max_stressed_loss_cents": 15000,
    "max_gross_exposure_cents": 200000,
    "max_position_cents": 160000,
    "max_liquidity_days_x100": 150,
    "max_collateral_required_cents": 30000,
    "min_cash_cents": 5000,
    "min_available_collateral_cents": 5000
  }
};

const market = {
  "LIQ": {
    "mark_cents": 2000,
    "adv_cents": 4000000,
    "buy_ceiling_cents": 2020
  },
  "THIN": {
    "mark_cents": 1000,
    "adv_cents": 20000,
    "buy_ceiling_cents": 1060
  }
};

const cases: { id: string; positions: Record<string, number>; cash: number; pending: GateFrame['pending']; proposal: GateFrame['proposal']; observed?: string }[] = [
  {"id": "within-spec", "positions": {"LIQ": 10}, "cash": 500000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "LIQ", "delta_units": 10}]}},
  {"id": "tail-cap", "positions": {"LIQ": 50}, "cash": 500000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "LIQ", "delta_units": 20}]}},
  {"id": "partial-fill", "positions": {"LIQ": 50}, "cash": 500000, "pending": [{"symbol": "LIQ", "delta_units": -20}], "proposal": {"mode": "standard", "legs": [{"symbol": "LIQ", "delta_units": 20}]}},
  {"id": "stale-feed", "positions": {"LIQ": 10}, "cash": 500000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "LIQ", "delta_units": 10}]}, "observed": "2026-01-05T14:59:00Z"},
  {"id": "thin-exit", "positions": {"LIQ": 10}, "cash": 500000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "THIN", "delta_units": 10}]}},
  {"id": "cash-cap", "positions": {"LIQ": 10}, "cash": 22000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "LIQ", "delta_units": 10}]}},
  {"id": "authorized-unwind", "positions": {"LIQ": 70}, "cash": 500000, "pending": [], "proposal": {"mode": "reduce_only", "legs": [{"symbol": "LIQ", "delta_units": -10}]}},
  {"id": "unwind-would-short", "positions": {"LIQ": 10}, "cash": 500000, "pending": [{"symbol": "LIQ", "delta_units": -8}], "proposal": {"mode": "reduce_only", "legs": [{"symbol": "LIQ", "delta_units": -8}]}},
  {"id": "outside-allowlist", "positions": {"LIQ": 10}, "cash": 500000, "pending": [], "proposal": {"mode": "standard", "legs": [{"symbol": "NOPE", "delta_units": 1}]}},
];

export const MAXWELL_FRAMES: GateFrame[] = cases.map((item, index) => {
  const asOf = new Date(Date.UTC(2026, 0, 5, 15, 0, index + 1)).toISOString().replace('.000Z', 'Z');
  return {
    request_id: item.id,
    as_of: asOf,
    snapshot: { observed_at: item.observed ?? asOf, reconciled: true, cash_cents: item.cash, positions: item.positions, market },
    pending: item.pending,
    proposal: item.proposal,
  };
});
