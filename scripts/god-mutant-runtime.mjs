import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
export function forecast(values) {
  if (values.length < 5 || !values.every(Number.isFinite)) return null;
  const n=values.length, x=(n-1)/2, y=values.reduce((a,b)=>a+b,0)/n;
  const slope=values.reduce((a,b,i)=>a+(i-x)*(b-y),0)/values.reduce((a,_,i)=>a+(i-x)**2,0);
  const estimate=y+slope*(n-x);
  const rmse=Math.sqrt(values.reduce((a,b,i)=>a+(b-y-slope*(i-x))**2,0)/n);
  return {estimate,rmse,samples:n};
}
export async function tick(state, handlers, persist) {
  const next=structuredClone(state);
  const jobs=next.jobs.filter(j=>j.status==='queued' && j.cost===0 && Object.hasOwn(handlers,j.kind)).slice(0,4);
  for (const job of jobs) {
    const before=structuredClone(next);
    try {
      job.result=await handlers[job.kind](structuredClone(job.input));
      job.status='done';
      await persist(next);
    } catch {
      Object.assign(next,before);
      const restored=next.jobs.find(j=>j.id===job.id);
      restored.status='failed';
      await persist(next);
      break;
    }
  }
  return next;
}
export async function save(path,state) {
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path+'.tmp',JSON.stringify(state),{mode:0o600});
  await rename(path+'.tmp',path);
}
export async function load(path) { return JSON.parse(await readFile(path,'utf8')); }
