import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { daemonHandler } from '../supabase/functions/daemon-capital/handler.ts';

const account = 'b0fc72ec-64f9-4d6a-8a11-9e5b8166c44a';
const url = 'https://example.invalid/functions/v1/daemon-capital/';
const headers = { 'content-type': 'application/json', authorization: 'Bearer example-fixture' };
const request = (path, value, overrides = {}) => new Request(url + path, { method: 'POST', headers, body: JSON.stringify(value), ...overrides });
const input = () => {
  const stamp = new Date().toISOString();
  return { origin: 'OPERATOR_ATTESTED', asOf: stamp, observedAt: stamp };
};
const decision = { action: 'ALLOW', origin: 'OPERATOR_ATTESTED', reasons: [], policyVersion: 'test', comparisons: [] };
const sql = await readFile(new URL('../supabase/migrations/20261205010000_daemon_capital_gate.sql', import.meta.url), 'utf8');

test('the public route only exposes delayed audit; private paths require operator identity and server-side evaluation', async () => {
  const calls = [];
  let signed = false, evaluations = 0;
  const handler = daemonHandler(async () => signed ? account : null, async (name,args) => {
    calls.push({name,args});
    return name.endsWith('audit') ? { receipts: [] } : { decision: 'ALLOW', executionEnabled:false };
  }, () => { evaluations++; return decision; });
  assert.equal((await handler(new Request(url+'audit?after=2'))).status,200);
  assert.deepEqual(calls.shift(),{name:'rise_daemon_public_audit',args:{p_after:2}});
  assert.equal((await handler(new Request(url+'audit?after=-1'))).status,400);
  assert.equal((await handler(new Request(url+'status'))).status,401);
  assert.equal((await handler(request('control',{action:'halt'}))).status,403);
  assert.equal(calls.length,0);
  signed = true;
  assert.equal((await handler(request('proposals',{frame:input(),requestId:randomUUID(),decision:'ALLOW'}))).status,400);
  assert.equal((await handler(request('proposals',{frame:{origin:'FIXTURE'},requestId:randomUUID()}))).status,422);
  assert.equal((await handler(request('control',{action:'restart',reconciled:'yes',expectedVersion:1,requestId:randomUUID()}))).status,400);
  assert.equal((await handler(request('proposals',{}, {body:' '.repeat(530000)}))).status,413);
  assert.equal((await handler(request('proposals',{}, {headers:{authorization:'Bearer a','content-type':'text/plain'}}))).status,415);
  assert.equal(calls.length,0);
  const r = await handler(request('proposals',{frame:input(),requestId:randomUUID()}));
  assert.equal(r.status,200);
  assert.equal(evaluations,1);
  assert.equal(calls[0].args.p_actor,account);
  assert.deepEqual(calls[0].args.p_evaluation,decision);
  assert.equal((await handler(new Request(url+'proposals'))).status,405);
});

test('receipts serialize operator decisions, delayed public commitments, retries, dead-man expiry and baseline incidents', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; grant usage on schema auth to authenticated; create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function public.is_app_operator() returns boolean language sql as 'select false';`);
    await db.exec(sql);
    async function cmd(op,id = null,input = {},assessment = null) {
      return (await db.query('select public.rise_daemon_command($1,$2,$3,$4,$5) as r',
        [op,op==='tick'?null:account,id,JSON.stringify(input),assessment===null?null:JSON.stringify(assessment)])).rows[0].r;
    }
    async function audit(after = 0) { return (await db.query('select public.rise_daemon_public_audit($1) as r',[after])).rows[0].r; }
    const first = await cmd('status');
    assert.equal(first.mode,'HALTED'); assert.equal(first.version,0); assert.equal(first.executionEnabled,false);
    const held = await cmd('proposal',randomUUID(),input(),decision);
    assert.equal(held.decision,'VETO'); assert.ok(held.reasons.includes('governance_gate_halted'));
    const ctl = {action:'restart',expectedVersion:0,reconciled:true,reason:'Private reconciliation note'};
    assert.equal((await cmd('control',randomUUID(),{...ctl,reconciled:false})).status,409);
    const restartId = randomUUID();
    const running = await cmd('control',restartId,ctl);
    assert.equal(running.mode,'REVIEW'); assert.equal(running.version,1);
    const repeated = await cmd('control',restartId,ctl); assert.equal(repeated.heartbeatUntil,running.heartbeatUntil);
    const id = randomUUID(), frame = input();
    const both = await Promise.all([cmd('proposal',id,frame,decision),cmd('proposal',id,frame,{...decision,action:'VETO'})]);
    assert.deepEqual(both[1],both[0]); assert.equal(both[0].decision,'ALLOW'); assert.equal(both[0].receipt.seq,3);
    assert.equal((await cmd('proposal',id,{...frame,test:'changed'},decision)).status,409);
    const expiredInput = {...frame,observedAt:new Date(Date.now()-40000).toISOString()};
    assert.equal((await cmd('proposal',randomUUID(),expiredInput,decision)).decision,'VETO');
    const fake = await cmd('proposal',randomUUID(),{...frame,origin:'FIXTURE'},decision); assert.equal(fake.status,422);
    await db.exec("update daemon_capital_private.control set heartbeat_until=clock_timestamp()-interval '1 second'");
    const late = await cmd('control',randomUUID(),{action:'heartbeat',expectedVersion:1});
    assert.equal(late.status,409);
    const dead = await cmd('tick'); assert.equal(dead.mode,'HALTED'); assert.equal(dead.version,2);
    assert.equal((await cmd('control',restartId,ctl)).mode,'HALTED');
    assert.equal((await cmd('control',randomUUID(),{action:'heartbeat',expectedVersion:2})).status,409);
    await cmd('control',randomUUID(),{...ctl,expectedVersion:2});
    const candidateVeto = await cmd('proposal',randomUUID(),input(),{...decision,action:'VETO',baselineBreach:false});
    assert.equal(candidateVeto.decision,'VETO'); assert.equal((await cmd('status')).mode,'REVIEW');
    const incident = await cmd('proposal',randomUUID(),input(),{...decision,baselineBreach:true,baselineBreaches:['gross_cap']});
    assert.equal(incident.decision,'VETO'); assert.equal((await cmd('status')).mode,'HALTED');
    const un = {...decision,action:'UNWIND_ONLY',baselineBreach:true};
    assert.equal((await cmd('proposal',randomUUID(),input(),un)).decision,'VETO');
    await cmd('control',randomUUID(),{...ctl,expectedVersion:(await cmd('status')).version});
    const correction = await cmd('proposal',randomUUID(),input(),un);
    assert.equal(correction.decision,'UNWIND_ONLY');
    assert.ok(correction.reasons.includes('corrective_review_only_gate_now_halted'));
    assert.equal((await cmd('status')).mode,'HALTED');
    assert.equal((await audit()).receipts.length,0);
    await db.exec("update daemon_capital_private.events set at=clock_timestamp()-interval '25 hours'");
    const publicLog = await audit();
    assert.equal(publicLog.delaySeconds,86400); assert.equal(publicLog.nextAfter,null);
    assert.ok(publicLog.receipts.some(row=>row.kind==='BASELINE_BREACH'));
    let prev='0'.repeat(64);
    for (const [index,row] of publicLog.receipts.entries()) {
      assert.deepEqual(Object.keys(row).sort(),['seq','kind','decision','recordedAt','previousHash','hash','commitment'].sort());
      assert.equal(row.seq,index+1); assert.equal(row.previousHash,prev);
      const expected=createHash('sha256').update(['daemon.log.v1',row.seq,row.recordedAt,row.kind,row.decision,row.commitment,prev].join('|')).digest('hex');
      assert.equal(row.hash,expected); prev=row.hash;
    }
    assert.ok(!JSON.stringify(publicLog).includes('Private reconciliation'));
    assert.equal((await audit(1)).receipts[0].seq,2);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from daemon_capital_private.events'));
    await assert.rejects(db.query("select public.rise_daemon_command('tick',null)"));
    await assert.rejects(db.query('select public.rise_daemon_operator()'));
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query("select public.rise_daemon_command('tick',null)"));
    assert.equal((await db.query('select public.rise_daemon_operator() as id')).rows[0].id,null);
  } finally { await db.close(); }
});
