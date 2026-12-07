import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import {
  CONFIGURED_BINANCE_US_DESTINATION,
  CONFIGURED_COINBASE_DESTINATION,
  OVERSEER_TABS,
  SWEEP_NETWORK,
  certificationPass,
  recordGodWin,
  sandboxDiff,
  simulateWaterfall,
  validateCapability,
  validateSweepDestination,
} from '../src/features/overseer/overseer.ts';
/**
 * The 17 real deck-section ids, read from deckSections.ts as text: node
 * cannot resolve that module's `@/` alias, so the test parses the source
 * instead of importing it — the coverage check stays honest.
 */
async function readDeckSections(): Promise<string[]> {
  const source = await readFile(new URL('../src/features/master/deckSections.ts', import.meta.url), 'utf8');
  const match = /export const deckSections = \[([\s\S]*?)\] as const/.exec(source);
  if (!match) throw new Error('deckSections list not found');
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
}

test('overseer tabs cover every real deck section', async () => {
  const deckSections = await readDeckSections();
  assert.equal(deckSections.length, 17);
  const covered = new Set(OVERSEER_TABS.map((tab) => tab.id));
  for (const section of deckSections) assert.ok(covered.has(section), `deck section ${section} has no Overseer row`);
  assert.ok(covered.has('play'), 'Strategy Game (#play) has no Overseer row');
});

test('forbidden capabilities are refused, allowed ones pass', () => {
  for (const forbidden of [
    'real_write', 'sign', 'pay', 'claim', 'submit', 'broadcast',
    'live_stripe_write', 'usdc_transfer', 'escrow_claim', 'escrow_submit',
    'escrow_pay', 'auto_sweep',
  ]) {
    const result = validateCapability(forbidden);
    assert.equal(result.allowed, false, forbidden);
  }
  for (const allowed of ['read', 'simulate', 'sandbox_write', 'game_god']) {
    assert.equal(validateCapability(allowed).allowed, true, allowed);
  }
  assert.equal(validateCapability('teleport').allowed, false);
});

test('sandbox diff only ever describes sandbox-vs-real differences', () => {
  const real = [{ id: 'a', kind: 'receipt' as const, amountUsdc: 75, note: '', at: '' }];
  const sandbox = [
    { id: 'a', kind: 'receipt' as const, amountUsdc: 80, note: '', at: '' },
    { id: 'b', kind: 'sweep' as const, amountUsdc: 10, note: '', at: '' },
  ];
  const diffs = sandboxDiff(real, sandbox);
  assert.equal(diffs.length, 2);
  assert.equal(diffs[0].field, 'amountUsdc');
  assert.equal(diffs[1].field, 'presence');
});

test('waterfall simulation is pure math and never touches real revenue', () => {
  const out = simulateWaterfall({ grossUsdc: 100, feePct: 2.9, fxRate: 1 });
  assert.equal(out.feeUsdc, 2.9);
  assert.equal(out.netUsdc, 97.1);
  assert.equal(out.netLocal, 97.1);
});

test('god wins land on a separate board and certification needs no assists', () => {
  const board = recordGodWin([], { arena: 'vault-grid', moves: 5, mode: 'god-plus', at: '' });
  assert.equal(board.length, 1);
  assert.equal(board[0].mode, 'god-plus');
  assert.equal(certificationPass({ started: true, assistsUsed: false, passed: false }), true);
  assert.equal(certificationPass({ started: true, assistsUsed: true, passed: false }), false);
  assert.equal(certificationPass({ started: false, assistsUsed: false, passed: false }), false);
});

test('sweep destination: Binance.US confirmed on Base; Coinbase has no address', () => {
  assert.equal(CONFIGURED_BINANCE_US_DESTINATION.address, '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098');
  assert.equal(CONFIGURED_BINANCE_US_DESTINATION.network, 'base');
  assert.equal(CONFIGURED_BINANCE_US_DESTINATION.confirmedByOwner, true);
  assert.equal(CONFIGURED_COINBASE_DESTINATION.address, null);
  assert.equal(SWEEP_NETWORK.chainId, 8453);
  assert.equal(SWEEP_NETWORK.chainIdHex, '0x2105');
  assert.equal(
    validateSweepDestination({ exchange: 'binance-us', address: CONFIGURED_BINANCE_US_DESTINATION.address }).valid,
    true,
  );
  assert.equal(
    validateSweepDestination({ exchange: 'binance-us', address: 'not-an-address' }).valid,
    false,
  );
  assert.equal(
    validateSweepDestination({
      exchange: 'binance-us',
      address: CONFIGURED_BINANCE_US_DESTINATION.address,
      primaryWallet: '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098',
    }).valid,
    false,
  );
});

test('overseer migrations execute and create the sandbox + sweep tables', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create function public.is_app_operator() returns boolean language sql as 'select true';
    `);
    for (const file of [
      '../supabase/migrations/20261206170000_overseer_sandbox_tables.sql',
      '../supabase/migrations/20261206170100_sweep_destinations.sql',
    ]) {
      await db.exec(await readFile(new URL(file, import.meta.url), 'utf8'));
    }
    const tables = await db.query(
      "select table_name from information_schema.tables where table_schema='public' and table_name like 'sandbox_%' or table_name like 'overseer_%' or table_name='sweep_destinations' order by 1",
    );
    assert.deepEqual(
      tables.rows.map((row) => (row as { table_name: string }).table_name),
      ['overseer_audit_events', 'overseer_sessions', 'sandbox_escrow', 'sandbox_ledger', 'sandbox_payments', 'sandbox_wallets', 'sweep_destinations'],
    );
    const seeded = await db.query(
      "select exchange, address, network, asset, confirmed_by_owner from public.sweep_destinations",
    );
    assert.equal(seeded.rows.length, 1);
    const row = seeded.rows[0] as Record<string, unknown>;
    assert.equal(row.exchange, 'binance-us');
    assert.equal(row.address, '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098');
    assert.equal(row.network, 'base');
    assert.equal(row.asset, 'USDC');
    assert.equal(row.confirmed_by_owner, true);
    // Sandbox tables accept inserts; nothing here can write a real ledger.
    await db.query(
      "insert into public.sandbox_ledger (kind, amount_usdc, note) values ('receipt', 75, 'simulated')",
    );
    const count = await db.query('select count(*)::int as n from public.sandbox_ledger');
    assert.equal((count.rows[0] as { n: number }).n, 1);
  } finally {
    await db.close();
  }
});
