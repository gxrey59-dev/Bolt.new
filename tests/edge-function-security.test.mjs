import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Security regression gate (Dec 10 audit). A new Edge Function, a new public
// route or new fund-moving code must be reviewed here before CI passes.
const root = new URL('../supabase/functions/', import.meta.url).pathname;
const functions = readdirSync(root).filter(name => !name.startsWith('_') && statSync(join(root, name)).isDirectory()
  && readdirSync(join(root, name)).includes('index.ts'));
const sourceOf = name => readdirSync(join(root, name)).filter(file => /\.(ts|mjs)$/.test(file) && !/\.test\./.test(file))
  .map(file => readFileSync(join(root, name, file), 'utf8')).join('\n');

const AUTH = /requireOperator|requireScanCaller|app_operators|is_app_operator|x-cron-secret|constructEvent|stripe-signature|auth\.getUser/;

// Reviewed public functions: each is read-only, verifies payment proofs itself, or is retired.
const PUBLIC = {
  'agent-merchant': 'public x402 merchant; settles only after on-chain authorization receipts',
  'binance-withdraw': 'retired stub, 410 for every route',
  'daemon-capital': "forwards the caller's own JWT to an operator-checked RPC",
  'get-config': 'returns {ok:true} only',
  'moltjobs-funding': 'requires a server-issued ticket claimed through a private RPC',
  'oracle-workspace': 'origin allowlist and hashed per-room host keys',
  'paid-delivery': 'public checkout; delivery only after on-chain payment proof',
  'rise-buyer-catalog': 'public read-only catalog',
  'rise-merchant-metrics': 'public read-only reputation MCP',
  'rise-public-status': 'public read-only status',
  'stripe-checkout': 'retired storefront, 410 for every route',
};

// Code that can sign or send funds. Only reviewed, operator-gated functions may contain it.
const MOVES_FUNDS = /sendRawTransaction|signTransaction|privateKeyToAccount|Keypair\.fromSecretKey|transfers\.create|payouts\.create|capital\/withdraw|withdraw\/apply|\/api\/v3\/order/;
const MAY_MOVE_FUNDS = {
  'swarm-wallet': 'Polygon swarm wallet; operator-only, its cron job is paused',
};

test('every Edge Function is either auth-gated or a reviewed public endpoint', () => {
  assert.ok(functions.length > 25, 'functions were found');
  const open = functions.filter(name => !AUTH.test(sourceOf(name)) && !Object.hasOwn(PUBLIC, name));
  assert.deepEqual(open, [], 'add an auth gate, or review the function and list it in PUBLIC with a reason');
  for (const name of Object.keys(PUBLIC)) assert.ok(functions.includes(name), `stale PUBLIC entry: ${name}`);
});

test('only reviewed, operator-gated functions contain fund-moving code', () => {
  const movers = functions.filter(name => MOVES_FUNDS.test(sourceOf(name))).sort();
  assert.deepEqual(movers, Object.keys(MAY_MOVE_FUNDS).sort());
  for (const name of movers) assert.match(sourceOf(name), AUTH, `${name} moves funds without an operator gate`);
});

test('retired money paths stay retired', () => {
  const withdraw = sourceOf('binance-withdraw');
  assert.match(withdraw, /status: 410/);
  assert.doesNotMatch(withdraw, /Deno\.env|fetch\(|BINANCE/);
});

test('browser code never references the service-role key', () => {
  const walk = dir => readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|js|jsx)$/.test(entry) ? [path] : [];
  });
  const leaks = walk(new URL('../src/', import.meta.url).pathname).filter(file => /service[_-]?role/i.test(readFileSync(file, 'utf8')));
  assert.deepEqual(leaks, []);
});
