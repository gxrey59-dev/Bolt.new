import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// Every table a migration creates must also have row level security enabled by
// some migration, so a new table can never ship readable by the public site key.
const dir = new URL('../supabase/migrations/', import.meta.url);
const sql = readdirSync(dir).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, dir), 'utf8').replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')).join('\n');
const name = raw => raw.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();
const created = new Set([...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)].map(m => name(m[1])));
const secured = new Set([...sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)\s+enable\s+row\s+level\s+security/gi)].map(m => name(m[1])));

test('every migrated public table enables row level security', () => {
  assert.ok(created.size > 20, 'migrations were read');
  const open = [...created].filter(table => !table.includes('.') && !secured.has(table)).sort();
  assert.deepEqual(open, []);
});
