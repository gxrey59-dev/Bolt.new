import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('scanner heartbeat reports quiet scans and never exposes response bodies', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema net;
      create table net._http_response(id int,created timestamptz,status_code int,content text);
      create function public.is_app_operator() returns boolean language sql stable as
       'select current_setting(''app.operator'', true) = ''yes''';`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261202170500_rise_scanner_heartbeat.sql',import.meta.url),'utf8'));
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.rise_scanner_heartbeat()'), /permission denied/);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select public.rise_scanner_heartbeat()'), /Operator access required/);
    await db.exec("reset role; set app.operator='yes'; set role authenticated");
    assert.equal((await db.query('select public.rise_scanner_heartbeat() as heartbeat')).rows[0].heartbeat,null);
    await db.exec(`reset role;
       insert into net._http_response values (1,now()-interval '20 seconds',200,'{"scanned":7,"signals":0,"tradesOpened":0,"tradesClosed":0,"killSwitchTripped":false,"privateDetail":"never return"}'),
         (2,now(),200,'not json'), (3,now(),403,'{"scanned":9,"signals":0,"tradesOpened":0,"tradesClosed":0,"killSwitchTripped":false}');
       set role authenticated;`);
    const result=(await db.query('select public.rise_scanner_heartbeat() as heartbeat')).rows[0].heartbeat;
    assert.deepEqual(Object.keys(result).sort(),['checkedAt','halted','scanned']);
    assert.equal(result.scanned,7);assert.equal(result.halted,false);
    assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  } finally { await db.close(); }
});
