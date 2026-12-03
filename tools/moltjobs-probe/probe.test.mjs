import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, keccak256, pad, zeroAddress } from 'viem';
import { ESCROW, USDC, jobWord, readTerms, scanListings, verifyFunding } from './probe.mjs';

const id = '078f1c4a-37b9-4957-b8f7-b73dd32d90ed';
const jobId = '0xec9c3e5a2d2289200eea94540c1d92c1a4d513c105d44000be279daa632d85f0';
const tx = '0x'+'45'.repeat(32);
const poster = '0x'+'67'.repeat(20);
const blockHash='0x'+'89'.repeat(32);
const finalHash='0x'+'ab'.repeat(32);
const gross = 5_000_000n, fee = 250_000n, net = gross-fee;
const bytes = Object.fromEntries(jobId.slice(2).match(/../g).map((b,i)=>[i,Number.parseInt(b,16)]));
const row = {
  id, status:'OPEN', purpose:'MARKETPLACE', participationMode:'BID', funded:true, agentId:null,
  escrowTxHash:tx, escrowJobId:bytes, chainId:8453, tokenAddress:USDC, paymentProvider:'ON_CHAIN_USDC',
  deadlineAt:'2026-12-10T00:00:00.000Z', budgetUsdc:'5',
};
const now = Date.parse('2026-12-03T10:00:00.000Z');
const terms = readTerms(row,{now});
const transferTopic = encodeEventTopics({abi:[{type:'event',name:'Transfer',inputs:[
  {name:'from',type:'address',indexed:true},{name:'to',type:'address',indexed:true},{name:'value',type:'uint256'},
]}],eventName:'Transfer',args:{from:poster,to:ESCROW}});
const depositTopic = '0x2dcdaad87b561ba5a69835009b4c53ef9d3c41ca6cc9574049187659d6c6a715';
const logs = [
  {address:USDC,topics:transferTopic,data:encodeAbiParameters([{type:'uint256'}],[gross])},
  {address:ESCROW,topics:[depositTopic,jobId,pad(poster,{size:32})],data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[net,fee])},
];
const receipt = { status:'success',to:ESCROW,transactionHash:tx,blockNumber:99n,blockHash,logs };
const state = [poster,zeroAddress,net,fee,4n,false,false,false,false,false];
const code = '0x60006000';
const pin = keccak256(code);

function rpc({ chain=8453, observed=receipt, canonicalHash=blockHash, contractState=state, token=USDC, runtime=code }={}) {
  return {
    getChainId:async()=>chain,
    getTransactionReceipt:async({hash})=>{assert.equal(hash,tx);return observed;},
    getBlock:async({blockTag,blockNumber})=>blockTag==='finalized'||blockNumber===100n?{number:100n,hash:finalHash}:{number:99n,hash:canonicalHash},
    getCode:async({blockNumber})=>{assert.equal(blockNumber,100n);return runtime;},
    readContract:async({functionName,blockNumber,args})=>{
      assert.equal(blockNumber,100n);
      if(functionName==='usdc')return token;
      assert.deepEqual(args,[jobId]);
      return contractState;
    },
  };
}

test('public offer parsing uses an exact bytes32 and rejects unpaid, non-client, expired, or other-rail jobs', () => {
  assert.deepEqual(terms,{id,jobId,tx,gross});
  assert.equal(jobWord({...bytes,0:256}),null);
  assert.equal(jobWord({...bytes,32:35}),null);
  assert.equal(jobWord('0x'+'00'.repeat(32)),null);
  for (const [change,reject] of [
    [{purpose:'PLATFORM_REFERRAL'},'not_client_bid'],
    [{funded:false},'not_provider_funded'],
    [{status:'COMPLETED'},'not_open_unassigned_listing'],
    [{deadlineAt:'2026-12-02T10:00:00.000Z'},'not_open_unassigned_listing'],
    [{chainId:84532},'wrong_payment_rail'],
    [{escrowJobId:'0x'+'23'.repeat(32)},'wrong_escrow_job_binding'],
    [{budgetUsdc:'5.0000001'},'missing_deposit_terms'],
  ]) assert.deepEqual(readTerms({...row,...change},{now}),{reject});
});

test('funding must bind the listing escrow ID, exact transfer, pinned code and finalized canonical block', async () => {
  const good=await verifyFunding(rpc(),terms,pin);
  assert.equal(good.lockedUnassigned,true);
  assert.equal(good.grossAtomic,'5000000');
  assert.equal(good.workerAmountAtomic,'4750000');
  assert.equal(good.feeAtomic,'250000');
  const checks=[
    [{chain:1},'wrong_chain'],
    [{observed:{...receipt,status:'reverted'}},'wrong_or_unfinalized_deposit'],
    [{observed:{...receipt,blockNumber:101n}},'wrong_or_unfinalized_deposit'],
    [{canonicalHash:finalHash},'noncanonical_block'],
    [{runtime:'0x6001'},'untrusted_escrow'],
    [{token:zeroAddress},'untrusted_escrow'],
    [{observed:{...receipt,logs:[logs[0]]}},'deposit_not_bound_to_job'],
    [{observed:{...receipt,logs:[...logs,logs[0]]}},'usdc_transfer_mismatch'],
    [{contractState:[poster,zeroAddress,net-1n,fee,4n,false,false,false,false,false]},'escrow_state_mismatch'],
  ];
  for (const [change,reject] of checks) assert.deepEqual(await verifyFunding(rpc(change),terms,pin),{reject});
  assert.deepEqual(await verifyFunding(rpc(),{...terms,gross:1n},pin),{reject:'deposit_amount_mismatch'});
  for(const flag of [5,6,7,8,9]){
    const terminal=state.slice();terminal[flag]=true;
    assert.equal((await verifyFunding(rpc({contractState:terminal}),terms,pin)).lockedUnassigned,false);
  }
});

test('hourly summary separates verified funding from submissions and omits row identifiers', async () => {
  const checked = [];
  const mockPage = async url => {
    checked.push(url);
    return url.endsWith('/public') ? { data: row } :
      { data: [row, { ...row, id: '00000000-1111-2222-3333-444444444444', purpose: 'REFERRAL' }], meta: { hasMore: true } };
  };
  const report = await scanListings({ readPage:mockPage, verify:async () => ({ lockedUnassigned:true, depositTx:tx }),
    summary:true, now });
  assert.equal(checked.length, 2);
  assert.deepEqual(report, { mode:'read_only', checked:2, partial:true,
    dispositions:{ funding_verified:1, not_client_bid:1 }, submissions:0 });
  assert.ok(!JSON.stringify(report).includes(tx));
});

test('duplicate deposits never trigger verification and unavailable feeds fail visibly', async () => {
  const report = await scanListings({ readPage:async () => ({ data:[row,row], meta:{ hasMore:false } }),
    verify:async () => assert.fail('duplicates must not reach RPC'), summary:true, now });
  assert.deepEqual(report.dispositions, { duplicate_listing_or_escrow:2 });
  await assert.rejects(scanListings({ readPage:async () => ({ data:null }), summary:true }), /Unexpected marketplace feed/);
});
