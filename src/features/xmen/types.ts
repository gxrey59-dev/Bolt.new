export type PowerId = 'sense' | 'trace' | 'shield' | 'focus' | 'route' | 'link' | 'restore' | 'adapt' | 'charge' | 'phase';

export interface PowerResult {
  id: PowerId;
  state: 'verified' | 'unavailable' | 'stale';
  summary: string;
  details: string[];
  observedAt: string | null;
  sources: string[];
  /** Exact public input URLs when a reading is reproducible from an external feed. */
  sourceUrls?: readonly string[];
  /** Small nonnegative reading derived from the operation. Absent when evidence cannot drive a board. */
  signal: number | null;
}

export const powerLabels: Record<PowerId, string> = {
  sense: 'Survey the feeds',
  trace: 'Trace a listing',
  shield: 'Inspect discovery filters',
  focus: 'Prioritize a deadline',
  route: 'Find a review route',
  link: 'Compare scout clocks',
  restore: 'Inspect recovery checkpoints',
  adapt: 'Select a healthy source',
  charge: 'Measure scan workload',
  phase: 'Separate open and expired leads',
};
