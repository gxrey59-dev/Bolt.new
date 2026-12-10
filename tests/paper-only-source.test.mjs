import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../supabase/functions/binance-feed/index.ts', import.meta.url), 'utf8');

test('Binance feed keeps live execution disabled in source', () => {
  assert.match(source, /const LIVE_EXECUTION_DISABLED = true/);
  assert.match(source, /if \(LIVE_EXECUTION_DISABLED && !config\.paperMode\)/);
  assert.match(source, /if \(LIVE_EXECUTION_DISABLED && stillOpen\.some\(\(trade\) => trade\.is_live === true\)\)/);
  assert.match(source, /path === "\/sell-dust"\) \{\n\s+return liveExecutionBlockedResponse\(LIVE_EXCHANGE_RETIRED\)/);
});

test('Binance feed cannot reach an exchange order or account-signing endpoint', () => {
  assert.doesNotMatch(source, /api\.binance|BINANCE_SECRET|X-MBX-APIKEY|\/api\/v3\/order/);
  assert.match(source, /function placeBinanceOrder\([^)]*\): Promise<ExchangeOrderResult> \{\n\s+void order;\n\s+return Promise\.resolve\(\{ orderId: null, error: LIVE_EXCHANGE_RETIRED, definitiveRejection: true \}\)/);
  assert.match(source, /async function getLiveUsdtBalance\(\): Promise<number> \{\n\s+throw new Error\(LIVE_EXCHANGE_RETIRED\)/);
});

test('paper-only API advertises an explicit execution policy', () => {
  assert.match(source, /executionPolicy: LIVE_EXECUTION_DISABLED \? "paper_only"/);
  assert.match(source, /code: "LIVE_EXECUTION_DISABLED"/);
});
