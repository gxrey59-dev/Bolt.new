import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, decodeFunctionData, encodeEventTopics, encodeFunctionResult, hashDomain, toHex, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { BASE_DEX, BASE_DEX_ABI as abi, createBaseDex } from '../wallet-policy/gas-flywheel/base-dex.mjs';

// Deliberately public fixture key, 1970 clock, fake RPC. No transaction signing or broadcast.
const holder=privateKeyToAccount('0x'+'17'.repeat(32)), outsider=privateKeyToAccount('0x'+'18'.repeat(32));
const { usdc,weth,factory,quoter,router,gasOracle }=BASE_DEX;
const pool='0x0000000000000000000000000000000000000777';
const latestHash='0x'+'11'.repeat(32), txHash='0x'+'22'.repeat(32), minedHash='0x'+'33'.repeat(32);
const now=1000000, input=1_000_000n, output=99_980_000_000_000n, cap=5_000_000_000_000n;
const domain={name:'USD Coin',version:'2',chainId:8453,verifyingContract:usdc};
const domainTypes={EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}]};
const eq=(x,y)=>x.toLowerCase()===y.toLowerCase();
const result=(functionName,value)=>encodeFunctionResult({abi,functionName,result:value});
function optionalEvent(name,contract,data,args,index){
  const event=abi.find((x)=>x.type==='event'&&x.name===name);
  return {address:contract,blockHash:minedHash,transactionHash:txHash,data,logIndex:toHex(index),removed:false,
    topics:encodeEventTopics({abi:[event],eventName:name,args})};
}
const log=(name,contract,values,args,index)=>{
  const event=abi.find((x)=>x.type==='event'&&x.name===name);
  return optionalEvent(name,contract,encodeAbiParameters(event.inputs.filter((x)=>!x.indexed),values),args,index);
};
function buildFixture(overrides={}){
  const control={chain:8453,quote:output,liquidity:10n**25n,poolWeth:50n*10n**18n,routerWeth:0n,
    routerNative:0n,allowance:0n,treasuryUsdc:10n*input,treasuryNative:10n**15n,age:0,nonce:42n,
    gasEstimate:120_000n,operator:100n,l1:100_000_000n,finalized:802n,receipt:null,transaction:null, wrongCanonical:false, wrongDomain:false,
    ...overrides,
  };
  const observations=[];
  const rpc=async(method,args)=>{
    observations.push({method,args});
    if(method==='eth_chainId')return toHex(control.chain);
    if(method==='eth_getBlockByNumber'){
      const tag=args[0];
      return {hash:tag==='0x322'?(control.wrongCanonical?latestHash:minedHash):latestHash,
        number:tag==='finalized'?toHex(control.finalized):tag==='0x322'?'0x322':'0x320',
        timestamp:toHex(now-control.age),baseFeePerGas:toHex(1_000_000)};
    }
    if(method==='eth_getCode')return eq(args[0],router)?'0x6000':'0x';
    if(method==='eth_getBalance')return toHex(eq(args[0],router)?control.routerNative:control.treasuryNative);
    if(method==='eth_maxPriorityFeePerGas')return toHex(1_000_000);
    if(method==='eth_getTransactionCount')return '0x2';
    if(method==='eth_getTransactionReceipt')return control.receipt;
    if(method==='eth_getTransactionByHash')return control.transaction;
    if(method==='eth_estimateGas')return toHex(control.gasEstimate);
    assert.equal(method,'eth_call');
    const {functionName, args:readArgs}=decodeFunctionData({abi,data:args[0].data});
    const to=args[0].to;
    if(functionName==='getPool')return result(functionName,readArgs[2]===100?pool:zeroAddress);
    if(functionName==='factory')return result(functionName,factory);
    if(functionName==='WETH9')return result(functionName,weth);
    if(functionName==='fee')return result(functionName,100);
    if(functionName==='balanceOf'){
      if(eq(to,weth)&&eq(readArgs[0],router))return result(functionName,control.routerWeth);
      if(eq(to,weth)&&eq(readArgs[0],pool))return result(functionName,control.poolWeth);
      if(eq(to,usdc)&&eq(readArgs[0],holder.address))return result(functionName,control.treasuryUsdc);
    }
    if(functionName==='allowance')return result(functionName,control.allowance);
    if(functionName==='name')return result(functionName,'USD Coin');
    if(functionName==='version')return result(functionName,'2');
    if(functionName==='decimals')return result(functionName,6);
    if(functionName==='nonces')return result(functionName,control.nonce);
    if(functionName==='DOMAIN_SEPARATOR')return result(functionName,control.wrongDomain?latestHash:hashDomain({domain,types:domainTypes}));
    if(functionName==='token0')return result(functionName,weth);
    if(functionName==='token1')return result(functionName,usdc);
    if(functionName==='liquidity')return result(functionName,control.liquidity);
    if(functionName==='slot0')return result(functionName,[(1n<<96n)/10_000n,0,0,2,2,0,true]);
    if(functionName==='quoteExactInputSingle'){
      assert.ok(eq(to,quoter));
      return result(functionName,[control.quote,(1n<<96n)/10_000n,0,90_000n]);
    }
    if(functionName==='multicall')return encodeAbiParameters([{type:'bytes[]'}],[['0x',result('exactInputSingle',control.quote),'0x','0x']]);
    if(functionName==='getL1FeeUpperBound'){
      assert.ok(eq(to,gasOracle));
      assert.ok(readArgs[0]>400n);
      return result(functionName,control.l1);
    }
    if(functionName==='getOperatorFee')return result(functionName,control.operator);
    assert.fail('Unrecognized read-only call '+functionName);
  };
  const dex=createBaseDex({rpc,relayer:holder.address,treasury:holder.address,now:()=>now});
  return {control,observations,rpc,dex,quote:()=>dex.quote({amountAtomic:input,maxSwapGasWei:cap})};
}
const prepare=async(dex,quote,signer=holder)=>dex.prepare({
  quote,permitSignature:await signer.signTypedData(quote.permit),revokeSignature:await signer.signTypedData(quote.revokePermit),
});
function setIncluded(fixture,prepared){
  const {transaction:tx}=prepared;
  fixture.control.transaction={
    hash:txHash,blockHash:minedHash,from:holder.address,to:router,value:'0x0',input:tx.data,nonce:toHex(tx.nonce),gas:toHex(tx.gas),
    maxFeePerGas:toHex(tx.maxFeePerGas),maxPriorityFeePerGas:toHex(tx.maxPriorityFeePerGas),type:'0x2',chainId:'0x2105',
  };
  fixture.control.receipt={transactionHash:txHash,blockHash:minedHash,blockNumber:'0x322',from:holder.address,to:router,status:'0x1',
    gasUsed:toHex(120_000),effectiveGasPrice:toHex(2_000_000),l1Fee:toHex(100_000_000),logs:[
      log('Approval',usdc,[input],{owner:holder.address,spender:router},1),
      log('Transfer',usdc,[input],{from:holder.address,to:pool},2),
      log('Transfer',weth,[output],{from:pool,to:router},3),
      log('Swap',pool,[-output,input,100n,100n,0],{sender:router,recipient:router},4),
      log('Withdrawal',weth,[output],{src:router},5),
      log('Approval',usdc,[0n],{owner:holder.address,spender:router},6),
    ]};
}
test('checks Base, fixed wallet roles, minimum 1 USDC and capped slippage before preparing',async()=>{
  const f=buildFixture({chain:84532});
  await assert.rejects(f.quote(),/other than Base mainnet/);
  assert.throws(()=>createBaseDex({rpc:f.rpc,treasury:holder.address,relayer:outsider.address}),/must match/);
  await assert.rejects(f.dex.quote({amountAtomic:999999n,maxSwapGasWei:cap}),/at least 1 native USDC/);
  await assert.rejects(f.dex.quote({amountAtomic:input,slippageBps:101n,maxSwapGasWei:cap}),/1–100 bps/);
  assert.equal(f.observations.some((x)=>x.method.startsWith('eth_send')),false);
});
test('blocks idle/illiquid or draining pools, nonempty router, approval, stale block and wrong USDC domain',async()=>{
  for(const config of [{liquidity:0n},{poolWeth:output*10n},{quote:output/2n}])await assert.rejects(buildFixture(config).quote(),/No sufficiently liquid/);
  await assert.rejects(buildFixture({routerWeth:1n}).quote(),/already holds/);
  await assert.rejects(buildFixture({routerNative:1n}).quote(),/already holds/);
  await assert.rejects(buildFixture({allowance:1n}).quote(),/existing approval/);
  await assert.rejects(buildFixture({age:31}).quote(),/stale/);
  await assert.rejects(buildFixture({wrongDomain:true}).quote(),/domain mismatch/);
});
test('prepares one pinned native swap with exact permit, explicit revocation, min out, deadline and economic bounds',async()=>{
  const f=buildFixture();
  const q=await f.quote();
  assert.equal(q.quotedNativeOutWei,output);
  assert.equal(q.minimumNativeOutWei,output*9950n/10000n);
  assert.equal(q.permit.message.value,input);
  assert.equal(q.revokePermit.message.value,0n);
  assert.equal(q.revokePermit.message.nonce,q.permit.message.nonce+1n);
  const p=await prepare(f.dex,q);
  assert.equal(p.transaction.gas,144000n);
  assert.equal(p.transaction.maxFeePerGas,3000000n);
  assert.equal(p.transaction.maxPriorityFeePerGas,1000000n);
  assert.equal(p.transaction.value,0n);
  assert.equal(p.transaction.from,holder.address);
  const {args:[deadline,calls]}=decodeFunctionData({abi,data:p.transaction.data});
  assert.equal(deadline,q.deadline);
  const decoded=calls.map((data)=>decodeFunctionData({abi,data}));
  assert.deepEqual(decoded.map((x)=>x.functionName),['selfPermit','exactInputSingle','unwrapWETH9','selfPermit']);
  assert.equal(decoded[0].args[1],input);
  assert.equal(decoded[1].args[0].amountOutMinimum,q.minimumNativeOutWei);
  assert.deepEqual(decoded[2].args,[q.minimumNativeOutWei,holder.address]);
  assert.equal(decoded[3].args[1],0n);
  assert.ok(p.gasBounds.bufferedL1Wei>0n&&p.gasBounds.bufferedOperatorWei>0n);
  assert.ok(p.gasBounds.maxEstimatedGasWei<cap);
  assert.doesNotThrow(()=>JSON.stringify(p.evidence));
  assert.equal(Object.hasOwn(p.evidence,'data'),false);
  assert.ok(f.observations.some(({method})=>method==='eth_estimateGas'));
  assert.ok(f.observations.some(({method,args})=>method==='eth_call'&&args[0].data===p.transaction.data));
});
test('refuses foreign signatures, stale permit nonce, excess aggregate gas and underestimated wallet gas',async()=>{
  let f=buildFixture();
  let q=await f.quote();
  await assert.rejects(prepare(f.dex,q,outsider),/pinned treasury/);
  f.control.nonce++;
  await assert.rejects(prepare(f.dex,q),/permit nonce or market changed/);
  f=buildFixture({l1:cap});
  q=await f.quote();
  await assert.rejects(prepare(f.dex,q),/exceeds policy cap/);
  f=buildFixture({treasuryNative:1n});
  q=await f.quote();
  await assert.rejects(prepare(f.dex,q),/cannot prepay/);
});
test('finalized receipt attributes exact token debit and ETH output after JSON recovery, not a quote',async()=>{
  const f=buildFixture();
  const p=await prepare(f.dex,await f.quote());
  const evidence=JSON.parse(JSON.stringify(p.evidence));
  assert.equal((await f.dex.verifyReceipt({prepared:evidence,txHash})).state,'pending');
  setIncluded(f,p);
  f.control.finalized=801n;
  assert.equal((await f.dex.verifyReceipt({prepared:evidence,txHash})).state,'awaiting_finality');
  f.control.finalized=802n;
  const done=await f.dex.verifyReceipt({prepared:evidence,txHash});
  assert.equal(done.state,'finalized');
  assert.equal(done.settledAt,now);
  assert.equal(done.receivedNativeWei,String(output));
  assert.equal(done.recipient,holder.address);
  assert.equal(done.gas.totalGasWei,'240100000100');
  assert.equal(done.netNativeWei,String(output-240100000100n));
  assert.equal(done.withinSwapGasPolicy,true);
  f.control.receipt.status='0x0';
  const reverted=await f.dex.verifyReceipt({prepared:evidence,txHash});
  assert.equal(reverted.state,'reverted');
  assert.equal(reverted.settledAt,now);
  f.control.wrongCanonical=true;
  await assert.rejects(f.dex.verifyReceipt({prepared:evidence,txHash}),/canonical authorized/);
});
test('fails closed on partial input and unrelated WETH sweep or unauthenticated native delivery',async()=>{
  const f=buildFixture();
  const p=await prepare(f.dex,await f.quote());
  setIncluded(f,p);
  f.control.receipt.logs[1]=log('Transfer',usdc,[input-1n],{from:holder.address,to:pool},2);
  await assert.rejects(f.dex.verifyReceipt({prepared:p.evidence,txHash}),/prove exact input/);
  setIncluded(f,p);
  f.control.receipt.logs[4]=log('Withdrawal',weth,[output+1n],{src:router},5);
  await assert.rejects(f.dex.verifyReceipt({prepared:p.evidence,txHash}),/prove exact input/);
  setIncluded(f,p);
  f.control.transaction.input=f.control.transaction.input.slice(0,-2)+'ff';
  await assert.rejects(f.dex.verifyReceipt({prepared:p.evidence,txHash}),/canonical authorized/);
});
