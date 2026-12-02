import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { AMOUNT, createMerchant, PAY_TO, reconcile, TERMS } from '../supabase/functions/agent-merchant/merchant.ts';
import { parseJob, solve } from '../supabase/functions/nitrous/router.ts';

const ROOT = 'https://track.example.invalid/functions/v1/agent-merchant';
const N = 1_000;
const NOW = 1_800_000_000;
const hex = (n, bytes) => '0x' + n.toString(16).padStart(bytes * 2, '0');
const uuid = n => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
const elapsed = start => performance.now() - start;
const round = n => Number(n.toFixed(3));
const p99 = values => round(values.slice().sort((a,b) => a-b)[Math.ceil(values.length*.99)-1] ?? 0);
const assets = name => new URL('../supabase/migrations/' + name, import.meta.url);
async function install(db,name) {
  await db.exec(await readFile(assets(name),'utf8'));
}
function seeded(initial) {
  let x=initial | 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}
const scenario = i => i <= 710 ? 'normal' : i <= 810 ? 'triple-replay' : i <= 850 ? 'lost-provider-response' :
  i <= 870 ? 'unconfirmed-chain' : i <= 895 ? 'unverified-payment' : i <= 915 ? 'synthetic-cap-denial' :
  i <= 935 ? 'wrong-payee' : i <= 955 ? 'invalid-job' : i <= 975 ? 'changed-content-replay' :
  i <= 990 ? 'verifier-fixed-bit-denial' : 'storage-outage-before-reservation';
function payload(i) {
  return { expected:[{id:'conversion',amountMinor:String(i+2)},{id:'fee',amountMinor:'500'},{id:'missing',amountMinor:'1'}],
    actual:[{id:'conversion',amountMinor:String(i+1)},{id:'fee',amountMinor:'500'},{id:'extra',amountMinor:'4'}] };
}
function request(i, payer, mode, body=payload(i)) {
  const sig = btoa(JSON.stringify({ x402Version: 2, accepted: TERMS,
    payload:{ signature:'0x' + '2'.repeat(130), authorization:{ from:payer,
      to:mode==='wrong-payee' ? hex(1,20) : PAY_TO, nonce:hex(i,32), value:AMOUNT,
      validAfter:String(NOW-1), validBefore:String(NOW+110) } } }));
  return new Request(ROOT+'/reconcile',{method:'POST',headers:{'content-type':'application/json','payment-signature':sig},
    body:JSON.stringify(body)});
}
function routerJob(i) {
  const n = i % 10 === 0 ? 21 : 9;
  const terms=Array.from({length:n},(_,j)=>[j,j,-1-(j%7)]);
  for(let j=0;j<n-1;j++) terms.push([j,j+1,6+j%3]);
  return parseJob({variables:n,terms,locks:[[0,i%2],[n-1,1]],targetEnergy:-1});
}
function checkRouter(job,out) {
  assert.equal(out.bits.length,job.variables);
  assert.ok(out.bits.every(x=>x===0||x===1));
  const energy=job.terms.reduce((sum,[i,j,w])=>sum+out.bits[i]*out.bits[j]*w,0);
  assert.equal(out.energy,energy);
  return job.locks.filter(([i,v])=>out.bits[i]===v).length;
}
async function merchant(db) {
  const out = {
    submitted:0, paidSimulated:0, deniedDefensively:0, noDuplicateSettlement:0, simulatedReceiptsWon:0,
    fixedBitsRetained:0,fixedBitsRequired:0,objectiveTargetsMet:0,routerCompleted:0,
    backendCounts:{}, faults:{}, paymentStatuses:{}, externalFeesUsd:0,
    realRevenueUsd:0, repeatBuyerWalletsSimulated:0,
  };
  const latencies=[], routerTimes=[], spends=new Map(), settlementCount=new Map(), chain=new Map(), attempts=new Map();
  const budget=new Map(Array.from({length:25},(_,i)=>[hex(i+300,20),N]));
  budget.set(hex(999,20),0);
  const dropStorage=new Set(), holdConfirmation=new Set(), holdBeforeBroadcast=new Set();
  const paymentKey = p => p.payer + ':' + p.nonce;
  const getMode = nonce => scenario(Number(BigInt(nonce)));
  const rq = async (op,p,d=null,b=null,t=null) => (await db.query(
    'select public.rise_agent_merchant_receipt($1,$2,$3,$4,$5,$6) receipt',[op,p.payer,p.nonce,d,b,t])).rows[0].receipt;
  const backend = {
    verify: async p => getMode(p.nonce) !== 'unverified-payment' && (spends.get(p.payer)??0)<budget.get(p.payer),
    head: async () => '0xe1',
    load: async p => {
      if(dropStorage.has(paymentKey(p))) throw new Error('Injected local DB read outage');
      return rq('load',p);
    },
    claim: (p,d,b)=>rq('claim',p,d,b),
    settle: async p => {
      const k=paymentKey(p);
      settlementCount.set(k,1+(settlementCount.get(k)??0));
      if (holdBeforeBroadcast.has(k)) throw new Error('Worker died after durable claim before broadcast');
      const spend=1+(spends.get(p.payer)??0);
      assert.ok(spend<=budget.get(p.payer),'mock wallet spend cap must be enforced before broadcast');
      spends.set(p.payer,spend);
      const n=Number(BigInt(p.nonce)), tx=hex(10_000+n,32);
      chain.set(k,tx);
      if (getMode(p.nonce)==='lost-provider-response') throw new Error('Provider response dropped after mock broadcast');
      return tx;
    },
    find: async p => chain.get(paymentKey(p))??null,
    confirm: async (tx,p) => !holdConfirmation.has(paymentKey(p)) && chain.get(paymentKey(p))===tx,
    finish: (p,t)=>rq('finish',p,null,null,t),
  };
  const handle = createMerchant(backend,ROOT,()=>NOW);
  const invoke = async (i,p,m,b) => {
    const r=await handle(request(i,p,m,b));
    out.paymentStatuses[r.status]=1+(out.paymentStatuses[r.status]??0);
    return r;
  };
  async function checkPaid(response,i) {
    assert.equal(response.status,200);
    assert.deepEqual(JSON.parse(atob(response.headers.get('Payment-Response'))).transaction,hex(10000+i,32));
    const result=await response.json();
    assert.equal(result.matchedCount,1);
    assert.equal(result.actualMinusExpectedMinor,'2');
    assert.deepEqual(result.entries.map(x=>x.status),['different','unexpected','matched','missing']);
  }
  async function run(i) {
    out.submitted++;
    const start=performance.now(), mode=scenario(i);
    out.faults[mode]=1+(out.faults[mode]??0);
    const payer=mode==='synthetic-cap-denial'?hex(999,20):hex(300+(i%25),20);
    const k=payer+':'+hex(i,32);
    const job=routerJob(i), result=solve(job,seeded(i));
    out.routerCompleted++;
    out.backendCounts[result.backend]=1+(out.backendCounts[result.backend]??0);
    routerTimes.push(result.latencyMs);
    const retained=checkRouter(job,result);
    out.fixedBitsRequired+=job.locks.length;
    out.fixedBitsRetained+=retained;
    if(result.targetMet) out.objectiveTargetsMet++;
    if(mode==='verifier-fixed-bit-denial') {
      // A deliberate negative input to an independent oracle, outside the payment path.
      const wrong=[...result.bits];
      wrong[0]^=1;
      assert.equal(checkRouter(job,{...result,bits:wrong,
        energy:job.terms.reduce((sum,[u,v,w])=>sum+wrong[u]*wrong[v]*w,0)}),job.locks.length-1);
      out.deniedDefensively++;
    } else if (mode==='wrong-payee'||mode==='unverified-payment'||mode==='synthetic-cap-denial') {
      assert.equal((await invoke(i,payer,mode)).status,402);
      out.deniedDefensively++;
    } else if (mode==='invalid-job') {
      const body=payload(i);
      body.expected.push(body.expected[0]);
      assert.equal((await invoke(i,payer,mode,body)).status,400);
      out.deniedDefensively++;
    } else {
      if(mode==='triple-replay') {
        const out=await Promise.all([invoke(i,payer,mode),invoke(i,payer,mode),invoke(i,payer,mode)]);
        for(const r of out) assert.ok([200,202].includes(r.status),'parallel duplicate must reuse receipt or return pending');
      }
      if(mode==='lost-provider-response') assert.equal((await invoke(i,payer,mode)).status,202);
      if(mode==='unconfirmed-chain') {
        holdConfirmation.add(k);
        assert.equal((await invoke(i,payer,mode)).status,202);
        holdConfirmation.delete(k);
      }
      if(mode==='storage-outage-before-reservation') {
        dropStorage.add(k);
        assert.equal((await invoke(i,payer,mode)).status,503);
        assert.ok(!settlementCount.has(k),'cannot broadcast during a reservation outage');
        dropStorage.delete(k);
      }
      await checkPaid(await invoke(i,payer,mode),i);
      out.paidSimulated++;
      attempts.set(k,1);
      if(mode==='changed-content-replay') {
        const body=payload(i);
        body.actual.pop();
        assert.equal((await invoke(i,payer,mode,body)).status,409);
        out.deniedDefensively++;
      }
    }
    latencies.push(elapsed(start));
  }
  for(let i=1;i<=N;i+=8) await Promise.all(Array.from({length:Math.min(8,N-i+1)},(_,j)=>run(i+j)));
  assert.equal(settlementCount.size,out.paidSimulated);
  for(const [k,n] of settlementCount) assert.ok(n===1&&attempts.has(k),'one charge per successful logical call');
  out.noDuplicateSettlement=out.paidSimulated;
  const rows=(await db.query(`select count(*)::int count,sum(case when transaction_hash is null then 0 else 1 end)::int settled
    from autocash_game_private.agent_merchant_receipts`)).rows[0];
  assert.deepEqual(rows,{count:out.paidSimulated,settled:out.paidSimulated});
  out.simulatedReceiptsWon=rows.settled;
  out.simulatedReconciliationVolumeUsdc=out.paidSimulated*Number(AMOUNT)/1e6;
  out.repeatBuyerWalletsSimulated=[...spends.values()].filter(n=>n>1).length;
  out.p99LogicalJobMs=p99(latencies);
  out.p99RouterMs=p99(routerTimes);
  // Separate boundary case. A durable merchant reservation left by a dead worker
  // before broadcast is intentionally fail-closed. Existing public code cannot requeue it.
  const before=N+1, stuckWallet=hex(333,20), stuckKey=stuckWallet+':'+hex(before,32);
  budget.set(stuckWallet,2);holdBeforeBroadcast.add(stuckKey);
  assert.equal((await invoke(before,stuckWallet,'normal')).status,202);
  holdBeforeBroadcast.delete(stuckKey);
  assert.equal((await invoke(before,stuckWallet,'normal')).status,202);
  assert.equal(settlementCount.get(stuckKey),1);
  assert.ok(!chain.has(stuckKey));
  out.preBroadcastFailure='remains pending, no receipt or automatic second settlement call';
  return out;
}
async function webhook(db) {
  const owner=uuid(1), key=uuid(2);
  const call=async(a,x={})=>(await db.query('select public.rise_pit_service($1,$2) v',[a,JSON.stringify({user:owner,...x})])).rows[0].v;
  const pack={key,amount:500,price:'price_track_day',units:100,session:'cs_track_day',pi:'pi_track_day'};
  await call('reserve_pack',pack);
  assert.equal((await call('snapshot')).paidPackUnits,0);
  const before=await call('snapshot');
  await Promise.all([0,1,2].map(()=>call('fulfill_pack',pack)));
  const after=await call('snapshot');
  assert.equal(after.paidPackUnits-before.paidPackUnits,100);
  assert.equal(after.creditsAvailable-before.creditsAvailable,100);
  await call('reverse_pack',pack);
  await call('fulfill_pack',pack);
  assert.equal((await call('snapshot')).paidPackUnits,0);
  const riskFirst={...pack,key:uuid(5),session:'cs_track_early',pi:'pi_track_early'};
  await call('reserve_pack',riskFirst);
  await call('reverse_pack',riskFirst);
  await call('fulfill_pack',riskFirst);
  assert.equal((await call('snapshot')).paidPackUnits,0);
  return { duplicateFulfillmentCalls:3, creditsGrantedOnce:100, staleReplayAfterReversalBlocked:true, reversalBeforeFulfillmentBlocked:true,
    signatureTesting:'not in harness; SQL invoked as already-validated provider event' };
}
async function queueTrack(db) {
  const owner=uuid(1000), seller=uuid(1002), verifier=uuid(1003), outsider=uuid(1004);
  const buyers=Array.from({length:40},(_,i)=>uuid(1100+i));
  await db.query('insert into public.app_operators values ($1)',[owner]);
  async function call(connection,a,actor,x={}) {
    const v=(await connection.query('select public.rise_pit_operations($1,$2,$3) v',
      [a,actor,JSON.stringify(x)])).rows[0].v;
    if(v.status>=400) throw Object.assign(new Error(v.error),{status:v.status});
    return v;
  }
  const rpc=(a,actor,x)=>call(db,a,actor,x);
  for(const [actor,role] of [[seller,'seller'],[verifier,'verifier'],...buyers.map(b=>[b,'buyer'])]) {
    const assigned=await rpc('assign',owner,{userId:actor,label:`Track ${role}`,role,maxQueue:8,maxQuoteMinor:Number(AMOUNT)});
    assert.equal(assigned.id,actor);
  }
  const deadline=Date.now()+30*60*1000;
  const jobFor=i=>({ownerId:owner,key:uuid(i+2000),sellerId:seller,verifierId:verifier,priceMinor:Number(AMOUNT),asset:'USDC',
    deadline:new Date(deadline+i).toISOString(),input:payload(i),constraints:['exact_reconciliation','all_ids','fixed_amount']});
  const prepare=async(job,buyer)=>{
    const proposed=await rpc('propose',buyer,job);
    assert.equal(proposed.state,'proposed');
    const acceptance=await rpc('accept',seller,{jobId:proposed.id,termsHash:proposed.termsHash});
    assert.equal(acceptance.state,'queued');
    return proposed;
  };
  const out={submitted:0,verified:0,invalidReportRejected:0,leaseRecoveries:0,staleLeasesRejected:0,
    idempotentProposalReplays:0,overCapacityRejected:0,unassignedActorDenied:0,verifyBeforeDeliveryDenied:0,
    persistentQueueRestartRecovered:0,disputesOpened:0,retained:0,required:0};
  const durations=[];
  for(let i=1;i<=N;i++) {
    const start=performance.now(),buyer=buyers[i%buyers.length];
    const job=jobFor(i), proposed=await prepare(job,buyer);
    out.submitted++;
    if(i%40===0) {
      for(let j=0;j<3;j++) {
        const replay=await rpc('propose',buyer,job);
        assert.equal(replay.id,proposed.id);
        out.idempotentProposalReplays++;
      }
      await assert.rejects(rpc('propose',buyer,{...job,priceMinor:job.priceMinor+1}),{status:409});
    }
    let {job:pulled}=await rpc('pull',seller);
    assert.equal(pulled.id,proposed.id);
    let report=reconcile(job.input).report;
    if(i%40===1) {
      // Advance only this fixture's lease to exercise the production reclaim path.
      const deadLease=pulled.leaseToken;
      await db.query("update autocash_game_private.pit_radio_jobs set lease_until=now()-interval '1 second' where id=$1",[pulled.id]);
      ({job:pulled}=await rpc('pull',seller));
      assert.equal(pulled.id,proposed.id);
      assert.notEqual(pulled.leaseToken,deadLease);
      assert.equal(pulled.attempts,2);
      await assert.rejects(rpc('deliver',seller,{jobId:pulled.id,leaseToken:deadLease,result:report}),{status:409});
      out.staleLeasesRejected++;
      out.leaseRecoveries++;
    }
    const tampered=i%40===3;
    if(tampered) report={...report,actualMinusExpectedMinor:'0'};
    if(i===1) {
      await assert.rejects(rpc('deliver',outsider,{jobId:pulled.id,leaseToken:pulled.leaseToken,result:report}),{status:403});
      await assert.rejects(rpc('verify',verifier,{jobId:pulled.id}),{status:409});
      out.unassignedActorDenied++;
      out.verifyBeforeDeliveryDenied++;
      const note=await rpc('message',buyer,{jobId:pulled.id,message:'Confirm the report must include all transaction IDs.'});
      assert.equal(note.ok,true);
    }
    await rpc('deliver',seller,{jobId:pulled.id,leaseToken:pulled.leaseToken,result:report});
    const review=await rpc('verify',verifier,{jobId:pulled.id});
    assert.equal(review.state,tampered?'failed':'verified');
    assert.equal(review.retained,tampered?1:3);
    out.retained+=review.retained;
    out.required+=review.required;
    if(tampered) {
      out.invalidReportRejected++;
      if(out.invalidReportRejected%5===0) {
        const dispute=await rpc('dispute',buyer,{jobId:pulled.id,message:'Track day: report amount failed verification.'});
        assert.equal(dispute.state,'disputed');
        out.disputesOpened++;
      }
    } else out.verified++;
    if(i===1) {
      const detail=await rpc('detail',buyer,{jobId:pulled.id});
      const messages=detail.messages;
      assert.deepEqual(messages.map(m=>m.kind),['propose','accept','lease','lease','message','deliver','verify']);
      assert.equal(messages[0].previousHash,null);
      for(let j=1;j<messages.length;j++) assert.equal(messages[j].previousHash,messages[j-1].hash);
      assert.equal(messages[0].payload.termsHash,messages[1].payload.termsHash);
      out.provenanceHashChainVerified=true;
    }
    durations.push(elapsed(start));
  }
  const waiters=[];
  for(let i=1;i<=8;i++) waiters.push(await prepare(jobFor(N+i),buyers[i%buyers.length]));
  await assert.rejects(prepare(jobFor(N+9),buyers[9]),{status:429});
  out.overCapacityRejected++;
  const artifact=await db.dumpDataDir();
  const recoveredDb=new PGlite({loadDataDir:artifact});
  try {
    const recovered=(await call(recoveredDb,'pull',seller)).job;
    assert.equal(recovered.id,waiters[0].id);
    out.persistentQueueRestartRecovered++;
  } finally { await recoveredDb.close(); }
  await assert.rejects(rpc('propose',buyers[0],{...jobFor(N+10),priceMinor:Number(AMOUNT)+1}),{status:403});
  const snapshot=await rpc('snapshot',owner);
  assert.equal(snapshot.stats.verified,out.verified);
  assert.equal(snapshot.stats.disputed,out.disputesOpened);
  assert.equal(snapshot.stats.failed,out.invalidReportRejected-out.disputesOpened);
  const cap=snapshot.alerts.find(a=>a.kind==='quote_cap');
  assert.ok(cap,'quote cap denial must open an inbox alert');
  await rpc('ack_alert',owner,{alertId:cap.id});
  const acknowledged=(await db.query('select acknowledged_at from autocash_game_private.pit_radio_alerts where id=$1',[cap.id])).rows[0];
  assert.ok(acknowledged?.acknowledged_at);
  out.pagingInboxVerified=true;
  out.constraintRetentionPercent=round(100*out.retained/out.required);
  out.injectedDisputePercent=round(100*out.disputesOpened/out.submitted);
  out.p99LogicalQueueJobMs=p99(durations);
  return out;
}
async function main() {
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema autocash_game_private;
      create table autocash_game_private.wallet_settings(singleton boolean,primary_evm text);
      create table public.app_operators(user_id uuid primary key);`);
    await install(db,'20261202232000_rise_agent_merchant.sql');
    await install(db,'20261202233500_rise_pit_lane.sql');
    const report = {mode:'track-day / local isolated simulation only', networkTransfers:0, merchant:await merchant(db), webhook:await webhook(db)};
    if (!process.argv.includes('--merchant-only')) {
      await install(db,'20261203001000_rise_pit_operations.sql');
      report.queue=await queueTrack(db);
    }
    console.log(JSON.stringify(report,null,2));
  } finally { await db.close(); }
}
await main();
