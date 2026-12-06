import assert from 'node:assert/strict';
import test from 'node:test';
import {performance} from 'node:perf_hooks';
import {openWalletPreflight} from '../wallet-policy/preflight.mjs';

test('SANDBOX bound wallet returns structured over-limit refusals before any network round trip',async t=>{
  const address='0x'+'ab'.repeat(20);
  const runtimeCode='0x6010';
  let calls=0;
  const wallet={
    getAddress:async()=>address,tableLimit:async()=>200_000n,MINIMUM_STAKE:async()=>200_000n,
    runner:{provider:{getNetwork:async()=>({chainId:8453n}),getCode:async()=>runtimeCode}},
    checkAdmission:async()=>{calls++;throw Error('network unavailable');},
  };
  await assert.rejects(openWalletPreflight(wallet,{address,runtimeCode:'0x6000'}),/wallet_unverified/);
  const check=await openWalletPreflight(wallet,{address,runtimeCode});
  const times=[];
  for(let i=0;i<200;i++){
    const started=performance.now();
    const result=await check(address,200_001n);
    times.push(performance.now()-started);
    assert.deepEqual(result,{reject:'over_table_limit',max:'200000',requested:'200001'});
  }
  assert.equal(calls,0);
  assert.deepEqual(await check(address,200_000n),{reject:'wallet_unavailable'});
  assert.equal(calls,1);
  times.sort((a,b)=>a-b);
  t.diagnostic('SANDBOX signer-local refusals n=200 p99='+times[197].toFixed(3)+'ms max='+times[199].toFixed(3)+'ms networkCalls=0');
});
