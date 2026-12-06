import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileWalletReadback } from '../src/features/master/walletReadback.ts';
const names = ['intake','settlement','queue','payouts'];
const now = Date.now();
const router = Object.fromEntries(names.map(l => [l,{held:true,state:['intake','queue'].includes(l)?'paused':'unknown'}]));
const bound = {status:'bound',address:'0x'+'1'.repeat(40),blockHash:'0x'+'2'.repeat(64),observedAt:new Date(now).toISOString(),
  paused:Object.fromEntries(names.map(l=>[l,true])),house:{reserveAtomic:0,costAtomic:null}};
test('unbound reports two router gates, withholds financial stops and amounts',()=>{
  const s=reconcileWalletReadback(router,{status:'unbound'},now);
  assert.deepEqual(names.map(l=>s.lanes[l].state),['paused','unknown','paused','unknown']);
  assert.equal(s.house,undefined);
  assert.equal(s.verification.costQuote,"no_bound_escrow");
  assert.equal(s.escrowAddress,null);
});
test('recent wallet observations must agree with each router gate',()=>{
  const confirmed=reconcileWalletReadback(router,bound,now);
  assert.ok(names.every(l=>confirmed.lanes[l].state==='paused'));
  assert.equal(confirmed.house.reserveAtomic,0);
  assert.equal(confirmed.escrowAddress,bound.address);
  const mixed=reconcileWalletReadback(router,{...bound,paused:{...bound.paused,payouts:false}},now);
  assert.equal(mixed.lanes.payouts.state,'unknown');
});
test('missing, stale, malformed or failed wallet readbacks never confirm a stop',()=>{
  for(const response of [null,{}, {status:'unverified'}, {...bound,observedAt:'bad'}, {...bound,paused:{}}, {...bound,blockHash:''},
      {...bound, observedAt:new Date(now-61000).toISOString()}]){
    const result=reconcileWalletReadback(router,response,now);
    assert.ok(names.every(l=>result.lanes[l].state==='unknown'));
    assert.equal(result.house,undefined);
    assert.equal(result.verification,undefined);
  }
});
