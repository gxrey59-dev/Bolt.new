import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayAuditMessage, verifiedTradingMode } from '../src/lib/auditDisplay.ts';

test('legacy LIVE audit wording is visibly marked unverified', () => {
  assert.equal(displayAuditMessage('Scan complete. Mode: LIVE. 4 pairs checked.'), 'Scan complete. Mode: LEGACY LIVE (UNVERIFIED). 4 pairs checked.');
  assert.match(displayAuditMessage('Live execution was attempted'), /legacy live-execution text \(unverified\)/);
});

test('ordinary paper audit wording is unchanged', () => {
  assert.equal(displayAuditMessage('Scan complete. Mode: PAPER.'), 'Scan complete. Mode: PAPER.');
});

test('trading mode helper is fail-closed', () => {
  assert.equal(verifiedTradingMode(null), 'Unverified');
  assert.equal(verifiedTradingMode({ paperMode: true, killSwitch: false }), 'Paper');
  assert.equal(verifiedTradingMode({ paperMode: false, killSwitch: true }), 'Halted');
  assert.equal(verifiedTradingMode({ paperMode: false, killSwitch: false }), 'Execution disabled');
});
