import { runScout } from './rise-soldiers.mjs';
import { tick, forecast, save, load } from './god-mutant-runtime.mjs';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
const dir=process.env.GOD_MUTANT_STATE_DIR;
if (!dir) throw Error('GOD_MUTANT_STATE_DIR must point to a persistent private volume');
await mkdir(dir,{recursive:true,mode:0o700});
const lock=join(dir,'worker.lock');
// A crashed run leaves its lock behind; reclaim it after one hour instead of blocking forever.
// Production runs server-side (supabase/functions/god-mutant) with leases in Postgres.
const lockAge=await stat(lock).then(s=>Date.now()-s.mtimeMs).catch(()=>null);
if(lockAge!==null&&lockAge>3600000) await unlink(lock).catch(()=>{});
const handle=await open(lock,'wx',0o600);
try {
 const path=join(dir,'state.json');
 let state;
 try { state=await load(path); } catch(e) { if(e.code!=='ENOENT') throw e; state={jobs:[],history:[]}; }
 if(!Array.isArray(state.jobs)||!Array.isArray(state.history)) throw Error('Invalid checkpoint');
 const slot=Math.floor(Date.now()/3600000);
 const id='scout-'+slot;
 if(!state.jobs.some(j=>j.id===id)){
  state.jobs=state.jobs.slice(-47);
  state.jobs.push({id,kind:'scout',status:'queued',cost:0,input:null});
  await save(path,state);
 }
 state=await tick(state,{scout:async()=>{
  const scan=await runScout({checkpointPath:join(dir,'scout.json')});
  if(scan.mode!=='live') throw Error('Live source unavailable');
  return {observedAt:scan.observedAt,leads:scan.results.leads};
 }},async next=>save(path,next));
 const job=state.jobs.find(j=>j.id===id);
 if(job?.status==='done'&&!state.history.some(h=>h.id===id)){
  state.history.push({id,count:job.result.leads.length,observedAt:job.result.observedAt});
  state.history=state.history.slice(-168);
  state.forecast=forecast(state.history.map(h=>h.count));
  await save(path,state);
 }
 console.log(JSON.stringify({id,status:job?.status,forecast:state.forecast??null}));
 if(job?.status!=='done') process.exitCode=1;
} finally {await handle.close();await unlink(lock);}
