import type { HedgeScenarioInput } from '../hedge/model';
import type { PowerResult } from '../xmen/types';
import type { HedgePower } from './types';

export type CasebookEntry = {
  operation: string;
  name: string;
  observedAt: string;
  scenario: Required<HedgeScenarioInput>;
  result: string;
  method: string[];
  marketInputs: string[];
};

export const casebookKey = 'rise.glass.casebook.v1';
export const casebookLimit = 24;

export function makeCasebookEntry(power: HedgePower, scenario: HedgeScenarioInput, reading: PowerResult | null): CasebookEntry | null {
  if (reading?.state !== 'verified' || reading.id !== power.arena || !reading.observedAt ||
      !Number.isFinite(Date.parse(reading.observedAt)) || reading.sourceUrls?.length !== 2) return null;
  return {
    operation: power.id, name: power.name, observedAt: reading.observedAt,
    scenario: { reductionPct: scenario.reductionPct, shockPct: scenario.shockPct, costBps: scenario.costBps ?? 0 },
    result: reading.summary, method: [...reading.details], marketInputs: [...reading.sourceUrls],
  };
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function validEntry(value: unknown): value is CasebookEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Partial<CasebookEntry>;
  return typeof e.operation === 'string' && typeof e.name === 'string' && typeof e.result === 'string' &&
    typeof e.observedAt === 'string' && Number.isFinite(Date.parse(e.observedAt)) && !!e.scenario &&
    [e.scenario.reductionPct, e.scenario.shockPct, e.scenario.costBps].every(Number.isFinite) &&
    stringList(e.method) && stringList(e.marketInputs) && e.marketInputs.length === 2;
}

export function readCasebook(storage: Pick<Storage, 'getItem'>): CasebookEntry[] {
  const raw = storage.getItem(casebookKey);
  if (raw === null) return [];
  if (raw.length > 256_000) throw new Error('The saved casebook is too large to open.');
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length > casebookLimit || !parsed.every(validEntry)) {
    throw new Error('The saved casebook could not be read.');
  }
  return parsed;
}

export function saveEntry(storage: Pick<Storage, 'getItem' | 'setItem'>, entry: CasebookEntry) {
  const entries = readCasebook(storage);
  const encoded = JSON.stringify(entry);
  if (entries.some(item => JSON.stringify(item) === encoded)) return { entries, added: false };
  if (entries.length >= casebookLimit) throw new Error('The casebook is full. Remove an entry before saving another.');
  const next = [entry, ...entries];
  storage.setItem(casebookKey, JSON.stringify(next));
  return { entries: next, added: true };
}
