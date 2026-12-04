import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Forge renders exact MIDI timing, retries safely and separates owners', async () => {
  const db = new PGlite();
  const owner = '00000000-0000-4000-8000-000000000001';
  const job = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema autocash_game_private;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.owner',true),'')::uuid $$;
      create function public.is_app_operator() returns boolean language sql as $$ select current_setting('app.operator',true)='yes' $$;`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261205021000_operator_midi_forge.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; set app.owner='${owner}'; set app.operator='yes'`);
    const create = (bpm, bars) => db.query("select public.rise_forge_create($1,$2,$3,'half-time') as id",[job,bpm,bars]);
    assert.equal((await create(90,8)).rows[0].id, job);
    await create(90,8);
    await assert.rejects(create(91,8), /changed/);
    await assert.rejects(create(90,33), /Invalid arrangement/);
    assert.equal((await db.query('select * from public.rise_forge_recent()')).rows.length,1);
    const read = async () => (await db.query('select public.rise_forge_download($1) as hex',[job])).rows[0].hex;
    const midi = Buffer.from(await read(),'hex');
    assert.equal(midi.subarray(0,4).toString(),'MThd');
    assert.equal(midi.readUInt16BE(12),24);
    assert.equal(midi.readUInt32BE(18),midi.length-22);
    assert.equal(midi.readUIntBE(26,3),666667);
    let total=0, kicks=0, snares=0;
    for(let i=29;i<midi.length;i+=4) {
      total+=midi[i];
      if(midi[i+1]===0x99 && midi[i+2]===36) kicks++;
      if(midi[i+1]===0x99 && midi[i+2]===38) snares++;
    }
    assert.equal(total,24*4*8); assert.equal(kicks,16); assert.equal(snares,8);
    assert.equal(midi.subarray(-3).toString('hex'),'ff2f00');
    await db.exec(`set app.owner='${job}'`);
    assert.equal(await read(),null);
    assert.deepEqual((await db.query('select * from public.rise_forge_recent()')).rows,[]);
    await db.exec("set app.operator='no'");
    await assert.rejects(create(90,8),/Operator access required/);
    await db.exec('reset role; set role anon');
    await assert.rejects(read(),/permission denied/);
  } finally { await db.close(); }
});
