import test from 'node:test';
import assert from 'node:assert/strict';
import {publicStatus} from '../supabase/functions/rise-public-status/status.ts';
const base='https://test.invalid/rise-public-status';
const empty={confirmedCount:'0',grossAtomic:'0',publicCount:'0',receipts:[]};
test('dyno, JSON and stream expose only confirmed public values and preserve exact decimals',async()=>{
 const handler=publicStatus(async()=>({...empty,privateWallet:'hidden'}),1,2);
 assert.match(await (await handler(new Request(base))).text(),/Gross received \(USDC\) +0\.000000/);
 const json=await (await handler(new Request(base,{headers:{accept:'application/json'}}))).json();
 assert.equal(json.publicCount,'0');assert.equal(json.privateWallet,undefined);
 let reads=0;
 const events=publicStatus(async()=>++reads===1?empty:{confirmedCount:'1',publicCount:'1',grossAtomic:'10000',receipts:[{id:'7',amountAtomic:'10000',payer:'private'}]},1,2);
 const raw=await (await events(new Request(base+'/events'))).text();
 assert.equal(raw.match(/event: snapshot/g).length,2);
 assert.match(raw,/"id":"7"/);assert.doesNotMatch(raw,/private|payer/);
 const down=publicStatus(async()=>{throw Error('private');},1,1);
 assert.equal((await down(new Request(base))).status,503);
 assert.match(await (await down(new Request(base+'/events'))).text(),/event: unavailable/);
});
