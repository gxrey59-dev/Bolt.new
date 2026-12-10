import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../supabase/functions/binance-feed/index.ts', import.meta.url), 'utf8');

test('Binance feed keeps live execution disabled in source', () => {
  assert.match(source, /const LIVE_EXECUTION_DISABLED = true/);
  assert.match(source, /if \(LIVE_EXECUTION_DISABLED && !config\.paperMode\)/);
  assert.match(source, /if \(LIVE_EXECUTION_DISABLED && stillOpen\.some\(\(trade\) => trade\.is_live === true\)\)/);
  assert.match(source, /if \(LIVE_EXECUTION_DISABLED\) return liveExecutionBlockedResponse\("Dust conversion/);
});

test('paper-only API advertises an explicit execution policy', () => {
  assert.match(source, /executionPolicy: LIVE_EXECUTION_DISABLED \? "paper_only"/);
  assert.match(source, /code: "LIVE_EXECUTION_DISABLED"/);
});
