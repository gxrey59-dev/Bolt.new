import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const hedgeDesk = await readFile(new URL('../src/features/hedge/HedgeDesk.tsx', import.meta.url), 'utf8');
const endpoint = await readFile(new URL('../supabase/functions/exchange-balances/index.ts', import.meta.url), 'utf8');
const hook = await readFile(new URL('../src/features/hedge/useExchangeBalances.ts', import.meta.url), 'utf8');

test('Stage 1 dashboard remains read-only and rejects simulated balance presentation', () => {
  assert.match(hedgeDesk, /Stage 1 · read only/);
  assert.match(hedgeDesk, /no simulated fallback is used/);
  assert.match(hedgeDesk, /Server-side operator authorization/);
  assert.doesNotMatch(hedgeDesk, /simulated balance|fallback balance/i);
});

test('Stage 1 exchange intake keeps auth and independent readbacks', () => {
  assert.match(endpoint, /getUser\(token\)/);
  assert.match(endpoint, /app_operators|is_app_operator/);
  assert.match(endpoint, /Promise\.all/);
  assert.doesNotMatch(endpoint, /binance/i);
  assert.match(endpoint, /coinbase/);
  assert.match(hook, /response\.status === 401 \|\| response\.status === 403/);
  assert.match(hook, /preserve|previous|data/i);
});
