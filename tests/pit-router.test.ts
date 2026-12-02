import assert from 'node:assert/strict';
import test from 'node:test';
import {parseJob,solve} from '../supabase/functions/nitrous/router.ts';
test('exact engine proves energy while respecting fixed bits',()=>{
  const r=solve(parseJob({variables:4,terms:[[0,0,-4],[1,1,-2],[0,1,8],[2,2,-1],[3,3,2]],locks:[[3,0]],targetEnergy:-4}));
  assert.equal(r.backend,'classical-exact');
  assert.equal(r.energy,-5);
  assert.deepEqual(r.bits,[1,0,1,0]);
  assert.deepEqual(r.constraints,{retained:1,required:1});
  assert.ok(r.optimalityProven && r.targetMet);
});
test('large search uses CPU annealing, reports measured evaluations, and does not claim quantum',()=>{
  const r=solve(parseJob({variables:32,terms:[[1,1,-1]],locks:[[31,1]]}),()=>0.5);
  assert.equal(r.backend,'classical-simulated-annealing');
  assert.equal(r.bits[31],1);
  assert.ok(r.evaluations>0 && r.latencyMs>=0);
  assert.equal(r.quantum,false);
  assert.equal(r.optimalityProven,false);
});
test('bad indices and duplicate constraints fail before computation',()=>{
  assert.throws(()=>parseJob({variables:4,terms:[[4,0,-1]],locks:[]}));
  assert.throws(()=>parseJob({variables:4,terms:[[0,0,-1]],locks:[[0,0],[0,1]]}));
});
