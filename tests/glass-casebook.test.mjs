import assert from 'node:assert/strict';
import test from 'node:test';
import { casebookKey, casebookLimit, makeCasebookEntry, readCasebook, saveEntry } from '../src/features/hedgePowers/glassCasebookModel.ts';

const power = { id: 'glass-counterpart', name: 'The counterpart theory', arena: 'focus' };
const scenario = { reductionPct: 25, shockPct: -10 };
const reading = { id: 'focus', state: 'verified', summary: '42%', details: ['Historical observation.'],
  observedAt: '2026-12-04T11:00:00Z', sourceUrls: ['https://example.com/btc', 'https://example.com/eth'] };
const entry = makeCasebookEntry(power, scenario, reading);
function storage() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
}

test('casebook captures only verified results with their exact sources and scenario', () => {
  assert.equal(entry.scenario.costBps, 0);
  assert.deepEqual(entry.marketInputs, reading.sourceUrls);
  for (const change of [{ state: 'stale' }, { state: 'unavailable' }, { sourceUrls: [] }, { id: 'shield' }, { observedAt: null }]) {
    assert.equal(makeCasebookEntry(power, scenario, { ...reading, ...change }), null);
  }
});

test('repeat saves deduplicate, changed inputs stay distinct, and malformed storage is preserved', () => {
  const tab = storage();
  assert.equal(saveEntry(tab, entry).added, true);
  assert.equal(saveEntry(tab, entry).added, false);
  const changed = makeCasebookEntry(power, { ...scenario, costBps: 4 }, reading);
  saveEntry(tab, changed);
  assert.deepEqual(readCasebook(tab), [changed, entry]);
  tab.setItem(casebookKey, 'corrupt');
  assert.throws(() => saveEntry(tab, entry));
  assert.equal(tab.getItem(casebookKey), 'corrupt');
});

test('a full casebook preserves previous entries and still recognizes duplicates', () => {
  const tab = storage();
  for (let n = 0; n < casebookLimit; n++) saveEntry(tab, { ...entry, result: String(n) });
  assert.throws(() => saveEntry(tab, entry), /full/);
  assert.equal(saveEntry(tab, { ...entry, result: '0' }).added, false);
  assert.equal(readCasebook(tab).length, casebookLimit);
});
