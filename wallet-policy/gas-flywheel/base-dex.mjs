// Base mainnet only. No key material, signatures made here, arbitrary calldata, or broadcast.
// Addresses: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments
// USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
import {
  decodeEventLog, decodeFunctionData, decodeFunctionResult, encodeFunctionData, getAddress, hashDomain,
  keccak256, parseAbi, parseSignature, recoverTypedDataAddress, serializeTransaction, size, toHex, zeroAddress,
} from 'viem';

export const BASE_DEX = Object.freeze({
  chainId: 8453,
  usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  weth: '0x4200000000000000000000000000000000000006',
  factory: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
  quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  router: '0x2626664c2603336E57B271c5C0b26F421741e481',
  gasOracle: '0x420000000000000000000000000000000000000F',
  sweepThresholdAtomic: 1_000_000n,
  maxSlippageBps: 100n,
});
const {chainId, usdc, weth, factory, quoter, router, gasOracle} = BASE_DEX;
const feeTiers = Object.freeze([100, 500, 3000]);
const BPS=10_000n, Q192=1n<<192n, FEE_SCALE=1_000_000n;
const MAX_IMPACT_BPS=100n, MAX_TICKS_CROSSED=8;
const MAX_QUOTE_AGE=30n, MAX_DEADLINE=120n;
const HALF_CURVE=0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
export const BASE_DEX_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function nonces(address) view returns (uint256)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function getPool(address,address,uint24) view returns (address)',
  'function factory() view returns (address)',
  'function fee() view returns (uint24)',
  'function WETH9() view returns (address)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function liquidity() view returns (uint128)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)',
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)',
  'function selfPermit(address token,uint256 value,uint256 deadline,uint8 v,bytes32 r,bytes32 s) payable',
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function unwrapWETH9(uint256 amountMinimum,address recipient) payable',
  'function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])',
  'function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)',
  'function getOperatorFee(uint256 gasUsed) view returns (uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 value)',
  'event Approval(address indexed owner,address indexed spender,uint256 value)',
  'event Withdrawal(address indexed src,uint256 wad)',
  'event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)',
]);
const a=BASE_DEX_ABI;
const eip712Domain=[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}];
const permitFields=[
  {name:'owner',type:'address'},{name:'spender',type:'address'},{name:'value',type:'uint256'},
  {name:'nonce',type:'uint256'},{name:'deadline',type:'uint256'},
];
const same=(x,y)=>typeof x==='string'&&typeof y==='string'&&x.toLowerCase()===y.toLowerCase();
const isHash=(x)=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x);
const isBytes=(x)=>typeof x==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x);
const address=(x)=>{
  if(typeof x!=='string'||!/^0x[0-9a-f]{40}$/i.test(x)||same(x,zeroAddress)) throw Error('Nonzero Base address required');
  return getAddress(x.toLowerCase());
};
const uint=(x,name)=>{
  if(typeof x==='bigint'&&x>=0n&&x<(1n<<256n))return x;
  if(typeof x==='number'&&Number.isSafeInteger(x)&&x>=0)return BigInt(x);
  if(typeof x==='string'&&(/^(?:0|[1-9][0-9]{0,77})$/.test(x)||/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(x))){
    const v=BigInt(x);if(v<(1n<<256n))return v;
  }
  throw Error('Missing or invalid '+name);
};
const ceil=(n,d)=>(n+d-1n)/d;
const freeze=(x)=>{ for(const v of Object.values(x)) if(v&&typeof v==='object'&&!Object.isFrozen(v))freeze(v); return Object.freeze(x); };
const encode=(functionName,args)=>encodeFunctionData({abi:a,functionName,args});
const decode=(functionName,data)=>decodeFunctionResult({abi:a,functionName,data});
const tags=(block)=>({blockHash:block.hash,requireCanonical:true});
const makePermit=(domain,owner,value,nonce,deadline)=>({
  domain, types:{Permit: permitFields}, primaryType:'Permit', message:{owner,spender:router,value,nonce,deadline},
});
const domainSeparator=(domain)=>hashDomain({domain,types:{EIP712Domain:eip712Domain}});
const bytesCode=(x)=>isBytes(x)&&x!=='0x';
function permitParts(signature){
  if(typeof signature!=='string'||!/^0x[0-9a-f]{130}$/i.test(signature))throw Error('65-byte EIP-2612 signature required');
  const {r,s,v,yParity}=parseSignature(signature);
  const parity=Number(v??(27+yParity));
  if(![27,28].includes(parity)||BigInt(s)===0n||BigInt(s)>HALF_CURVE)throw Error('Invalid EIP-2612 signature parity or scalar');
  return [parity,r,s];
}
function economic(maximum,minimum,ratio,approved){
  if(maximum<=0n||maximum>approved||maximum>=minimum||maximum*BPS>minimum*ratio)throw Error('Swap gas exceeds policy cap or minimum-output ratio');
}
function eventList(receipt,contract,eventName){
  return receipt.logs.filter((log)=>same(log.address,contract)&&log.removed!==true&&same(log.blockHash,receipt.blockHash)&&same(log.transactionHash,receipt.transactionHash))
    .flatMap((log)=>{
      try {
        const decoded=decodeEventLog({abi:a,data:log.data,topics:log.topics,strict:true});
        return decoded.eventName===eventName?[{index:uint(log.logIndex,'logIndex'),args:decoded.args}]:[];
      }
      catch { return []; }
    });
}
function unique(rows,name){ if(rows.length!==1)throw Error('Expected one '+name);return rows[0].args; }

export function createBaseDex({rpc,treasury,relayer,now=()=>Math.floor(Date.now()/1_000),maxFeeRatioBps=2000n}={}) {
  if(typeof rpc!=='function'||typeof now!=='function')throw Error('Provide a read-only Base RPC function and clock');
  const owner=address(relayer);
  if(!same(address(treasury),owner)||[usdc,weth,factory,quoter,router,gasOracle].some((a)=>same(owner,a))) {
    throw Error('An independent self-funded treasury and relayer EOA must match');
  }
  const ratio=uint(maxFeeRatioBps,'fee ratio');
  if(ratio===0n||ratio>=BPS)throw Error('Fee ratio must be between 1 and 9999 bps');
  const issued=new WeakSet();
  const read=(to,fn,args,block)=>rpc('eth_call',[{to,data:encode(fn,args)},tags(block)]).then((data)=>decode(fn,data));
  async function snapshot(tag='latest'){
    const [chain,block]=await Promise.all([rpc('eth_chainId',[]),rpc('eth_getBlockByNumber',[tag,false])]);
    if(uint(chain,'chain identity')!==8453n)throw Error('Refusing a chain other than Base mainnet');
    if(!isHash(block?.hash))throw Error('Missing canonical Base block');
    return {hash:block.hash,number:uint(block.number,'block number'),timestamp:uint(block.timestamp,'block time'),baseFeePerGas:uint(block.baseFeePerGas,'base fee')};
  }
  function requireFresh(block) {
    const t=uint(now(),'clock');
    if(block.timestamp+MAX_QUOTE_AGE<t||block.timestamp>t+5n)throw Error('Base latest block is stale or clock disagrees');
  }
  async function routingIntegrity(block,amount){
    const [ownerCode,routerCode,routerFactory,routerWeth,routerWethBalance,routerNative,tokenBalance,allowance,nativeBalance] = await Promise.all([
      rpc('eth_getCode',[owner,tags(block)]),rpc('eth_getCode',[router,tags(block)]),read(router,'factory',[],block),
      read(router,'WETH9',[],block),read(weth,'balanceOf',[router],block),rpc('eth_getBalance',[router,tags(block)]),
      read(usdc,'balanceOf',[owner],block),read(usdc,'allowance',[owner,router],block),rpc('eth_getBalance',[owner,tags(block)]),
    ]);
    if(ownerCode!=='0x'||!bytesCode(routerCode)||!same(routerFactory,factory)||!same(routerWeth,weth))throw Error('Router or self-funded owner binding is invalid');
    if(routerWethBalance!==0n||uint(routerNative,'router native balance')!==0n)throw Error('Router already holds ETH/WETH; avoid sweeping an unrelated balance');
    if(tokenBalance<amount||allowance!==0n)throw Error('Insufficient treasury USDC or unexpected existing approval');
    return {routerCodeHash:keccak256(routerCode),nativeBalanceWei:uint(nativeBalance,'treasury native balance')};
  }
  async function route(block,amount,fee){
    const pool=await read(factory,'getPool',[weth,usdc,fee],block);
    if(same(pool,zeroAddress))return null;
    const [poolFactory,poolFee,t0,t1,liq,slot,poolBalance,result]=await Promise.all([
      read(pool,'factory',[],block),read(pool,'fee',[],block),read(pool,'token0',[],block),read(pool,'token1',[],block),
      read(pool,'liquidity',[],block),read(pool,'slot0',[],block),read(weth,'balanceOf',[pool],block),
      read(quoter,'quoteExactInputSingle',[{tokenIn:usdc,tokenOut:weth,amountIn:amount,fee,sqrtPriceLimitX96:0n}],block),
    ]);
    if(!same(poolFactory,factory)||Number(poolFee)!==fee||!same(t0,weth)||!same(t1,usdc)||!slot[6]||liq===0n||slot[0]===0n)return null;
    const [quoted,,ticks]=result;
    const spot=amount*Q192*(FEE_SCALE-BigInt(fee))/(slot[0]*slot[0]*FEE_SCALE);
    if(spot===0n||quoted===0n||quoted*100n>poolBalance||Number(ticks)>MAX_TICKS_CROSSED||
      quoted*BPS < spot*(BPS-MAX_IMPACT_BPS)||quoted*BPS>spot*(BPS+MAX_IMPACT_BPS))return null;
    return {pool:address(pool),fee,quotedNativeOutWei:quoted};
  }
  async function quote({amountAtomic,slippageBps=50n,maxSwapGasWei}={}){
    const amount=uint(amountAtomic,'input amount');
    const slippage=uint(slippageBps,'slippage bps');
    const cap=uint(maxSwapGasWei,'maximum total swap gas wei');
    if(amount<BASE_DEX.sweepThresholdAtomic||amount>=(1n<<96n))throw Error('Sweep requires at least 1 native USDC and a bounded input');
    if(slippage===0n||slippage>BASE_DEX.maxSlippageBps||cap===0n)throw Error('Nonzero gas cap and 1–100 bps slippage required');
    const block=await snapshot(); requireFresh(block);
    const [integrity,name,version,nonce,separator,decimals,...routes]=await Promise.all([
      routingIntegrity(block,amount),read(usdc,'name',[],block),read(usdc,'version',[],block),
      read(usdc,'nonces',[owner],block),read(usdc,'DOMAIN_SEPARATOR',[],block),read(usdc,'decimals',[],block),
      ...feeTiers.map((fee)=>route(block,amount,fee).catch(()=>null)),
    ]);
    if(!name||version!=='2'||Number(decimals)!==6)throw Error('Unexpected native USDC permit version or decimals');
    const domain={name,version,chainId,verifyingContract:usdc};
    if(!same(domainSeparator(domain),separator))throw Error('Native USDC EIP-2612 domain mismatch');
    const best=routes.filter(Boolean).sort((x,y)=>x.quotedNativeOutWei>y.quotedNativeOutWei?-1:x.quotedNativeOutWei<y.quotedNativeOutWei?1:x.fee-y.fee)[0];
    if(!best)throw Error('No sufficiently liquid and market-consistent Uniswap V3 route');
    const minimum=best.quotedNativeOutWei*(BPS-slippage)/BPS;
    if(minimum===0n||minimum<=cap)throw Error('Minimum native ETH output does not cover approved swap gas');
    const deadline=block.timestamp+MAX_DEADLINE;
    const q=freeze({
      ...best,chainId,owner,amountAtomic:amount,minimumNativeOutWei:minimum,maxSwapGasWei:cap,slippageBps:slippage,
      routerCodeHash:integrity.routerCodeHash,blockHash:block.hash,blockNumber:block.number,quotedAt:block.timestamp,deadline,
      permit:makePermit(domain,owner,amount,nonce,deadline), revokePermit:makePermit(domain,owner,0n,nonce+1n,deadline),
    });
    issued.add(q);
    return q;
  }
  async function prepare({quote:q,permitSignature,revokeSignature}={}){
    if(!issued.has(q))throw Error('Prepare requires this adapter’s immutable live quote');
    const block=await snapshot(); requireFresh(block);
    if(block.timestamp<q.quotedAt||block.timestamp-q.quotedAt>MAX_QUOTE_AGE||uint(now(),'clock')>q.quotedAt+MAX_QUOTE_AGE||block.timestamp>=q.deadline)throw Error('Swap quote expired; obtain a new quote without submitting');
    const [integrity,nonce,refresh,priority,pendingNonce]=await Promise.all([
      routingIntegrity(block,q.amountAtomic),read(usdc,'nonces',[owner],block),route(block,q.amountAtomic,q.fee),
      rpc('eth_maxPriorityFeePerGas',[]),rpc('eth_getTransactionCount',[owner,'pending']),
    ]);
    if(!same(integrity.routerCodeHash,q.routerCodeHash)||nonce!==q.permit.message.nonce||
      !refresh||!same(refresh.pool,q.pool)||refresh.quotedNativeOutWei<q.minimumNativeOutWei)throw Error('Router, permit nonce or market changed during preflight');
    const permit=permitParts(permitSignature),revoke=permitParts(revokeSignature);
    const [granter,revoker]=await Promise.all([
      recoverTypedDataAddress({...q.permit,signature:permitSignature}),recoverTypedDataAddress({...q.revokePermit,signature:revokeSignature}),
    ]);
    if(!same(granter,owner)||!same(revoker,owner))throw Error('Permit signature does not match the pinned treasury');
    const swap=encode('exactInputSingle',[{
      tokenIn:usdc,tokenOut:weth,fee:q.fee,recipient:router,amountIn:q.amountAtomic,amountOutMinimum:q.minimumNativeOutWei,sqrtPriceLimitX96:0n,
    }]);
    // A second exact-zero permit ensures even a partial fill cannot leave allowance outstanding.
    // SwapRouter02 unwraps all WETH it holds. Preflight forbids unrelated balances; the receipt
    // independently proves WETH from this pool equals the amount unwrapped for this relayer.
    const data=encode('multicall',[q.deadline,[
      encode('selfPermit',[usdc,q.amountAtomic,q.deadline,...permit]),swap,
      encode('unwrapWETH9',[q.minimumNativeOutWei,owner]),encode('selfPermit',[usdc,0n,q.deadline,...revoke]),
    ]]);
    const maxPriorityFeePerGas=uint(priority,'priority fee');
    const maxFeePerGas=block.baseFeePerGas*2n+maxPriorityFeePerGas;
    if(maxFeePerGas===0n)throw Error('Missing Base transaction fee');
    const call={from:owner,to:router,data,value:'0x0',maxFeePerGas:toHex(maxFeePerGas),maxPriorityFeePerGas:toHex(maxPriorityFeePerGas)};
    const [simulation,estimate]=await Promise.all([
      rpc('eth_call',[call,tags(block)]),rpc('eth_estimateGas',[call,toHex(block.number)]),
    ]);
    const sim=decode('multicall',simulation);
    if(sim.length!==4)throw Error('Atomic permit + swap + unwrap simulation returned an incomplete result');
    const simulatedNativeOutWei=decode('exactInputSingle',sim[1]);
    if(simulatedNativeOutWei<q.minimumNativeOutWei)throw Error('Atomic swap simulation output fell below minimum');
    const gas=ceil(uint(estimate,'gas estimate')*120n,100n);
    if(gas===0n||gas>1_250_000n)throw Error('Swap gas limit exceeds adapter safety limit');
    const txNonce=uint(pendingNonce,'pending transaction nonce');
    if(txNonce>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Transaction nonce too large');
    const transaction={type:'eip1559',chainId,from:owner,to:router,value:0n,data,gas,nonce:Number(txNonce),maxFeePerGas,maxPriorityFeePerGas};
    const unsigned=serializeTransaction({...transaction,from:undefined});
    const [l1,operator]=await Promise.all([
      read(gasOracle,'getL1FeeUpperBound',[BigInt(size(unsigned))],block),read(gasOracle,'getOperatorFee',[gas],block),
    ]);
    // Buffer the historical oracle estimate for next-block fee changes. The OP data/operator
    // component is not cryptographically capped by EIP-1559. Executor also enforces wallet risk.
    const maxEstimatedGasWei=gas*maxFeePerGas+2n*l1+2n*operator;
    economic(maxEstimatedGasWei,q.minimumNativeOutWei,ratio,q.maxSwapGasWei);
    if(integrity.nativeBalanceWei<maxEstimatedGasWei)throw Error('Treasury cannot prepay the estimated total Base gas');
    const evidence=freeze({
      chainId,owner,router,pool:q.pool,fee:q.fee,routerCodeHash:q.routerCodeHash,inputDigest:keccak256(data),
      amountAtomic:String(q.amountAtomic),minimumNativeOutWei:String(q.minimumNativeOutWei),simulatedNativeOutWei:String(simulatedNativeOutWei),
      gasLimit:String(gas),nonce:String(txNonce),maxFeePerGas:String(maxFeePerGas),maxPriorityFeePerGas:String(maxPriorityFeePerGas),
      maxEstimatedGasWei:String(maxEstimatedGasWei),maxSwapGasWei:String(q.maxSwapGasWei),feeRatioBps:String(ratio),
      quoteBlockHash:q.blockHash,preparedBlockHash:block.hash,preparedAt:String(block.timestamp),deadline:String(q.deadline),
    });
    return Object.freeze({transaction:Object.freeze(transaction),evidence,
      gasBounds:Object.freeze({estimatedL2Wei:gas*maxFeePerGas, bufferedL1Wei:2n*l1, bufferedOperatorWei:2n*operator,maxEstimatedGasWei})});
  }
  async function verifyReceipt({prepared,txHash}={}){
    const p=prepared?.evidence??prepared;
    if(!isHash(txHash)||p?.chainId!==chainId||!same(p.owner,owner)||!same(p.router,router)||
      !isHash(p.inputDigest)||!isHash(p.routerCodeHash)||!feeTiers.includes(p.fee))throw Error('Missing or mismatched public swap evidence');
    const pool=address(p.pool),amount=uint(p.amountAtomic,'saved input'),minimum=uint(p.minimumNativeOutWei,'saved minimum output');
    const [finalized,receipt]=await Promise.all([snapshot('finalized'),rpc('eth_getTransactionReceipt',[txHash])]);
    if(!receipt)return {state:'pending',txHash};
    const number=uint(receipt.blockNumber,'receipt block');
    if(!same(receipt.transactionHash,txHash)||!isHash(receipt.blockHash)||!same(receipt.to,router)||!same(receipt.from,owner))throw Error('Swap receipt identity mismatch');
    if(number>finalized.number)return {state:'awaiting_finality',txHash,blockNumber:String(number),blockHash:receipt.blockHash};
    const [block,tx]=await Promise.all([rpc('eth_getBlockByNumber',[receipt.blockNumber,false]),rpc('eth_getTransactionByHash',[txHash])]);
    if(!same(block?.hash,receipt.blockHash)||uint(block.number,'canonical block')!==number||!same(tx?.hash,txHash)||
      !same(tx.blockHash,receipt.blockHash)||!same(tx.from,owner)||!same(tx.to,router)||
      !isBytes(tx.input)||!same(keccak256(tx.input),p.inputDigest)||uint(tx.value,'transaction value')!==0n||
      uint(tx.nonce,'transaction nonce')!==uint(p.nonce,'saved nonce')||uint(tx.gas,'transaction gas')!==uint(p.gasLimit,'saved gas')||
      uint(tx.maxFeePerGas,'transaction max fee')!==uint(p.maxFeePerGas,'saved max fee')||
      uint(tx.maxPriorityFeePerGas,'transaction max priority fee')!==uint(p.maxPriorityFeePerGas,'saved max priority fee')||tx.type!=='0x2'||uint(tx.chainId,'transaction chain')!==8453n){
      throw Error('Transaction is not the canonical authorized Base swap');
    }
    const batch=decodeFunctionData({abi:a,data:tx.input});
    const deadline=uint(p.deadline,'authorized deadline');
    if(batch.functionName!=='multicall'||batch.args[0]!==deadline||batch.args[1]?.length!==4)throw Error('Unexpected canonical swap envelope');
    const [approve,exchange,unwrap,revoke]=batch.args[1].map((data)=>decodeFunctionData({abi:a,data}));
    const terms=exchange.args[0];
    if(approve.functionName!=='selfPermit'||revoke.functionName!=='selfPermit'||!same(approve.args[0],usdc)||!same(revoke.args[0],usdc)||
      approve.args[1]!==amount||revoke.args[1]!==0n||approve.args[2]!==deadline||revoke.args[2]!==deadline||
      exchange.functionName!=='exactInputSingle'||!same(terms?.tokenIn,usdc)||!same(terms?.tokenOut,weth)||terms?.fee!==p.fee||
      !same(terms.recipient,router)||terms.amountIn!==amount||terms.amountOutMinimum!==minimum||terms.sqrtPriceLimitX96!==0n||
      unwrap.functionName!=='unwrapWETH9'||unwrap.args[0]!==minimum||!same(unwrap.args[1],owner)){
      throw Error('Canonical swap calldata does not prove bounded input and pinned ETH recipient');
    }
    const at={hash:block.hash};
    const [code,canonicalPool]=await Promise.all([rpc('eth_getCode',[router,tags(at)]),read(factory,'getPool',[weth,usdc,p.fee],at)]);
    if(!bytesCode(code)||!same(keccak256(code),p.routerCodeHash)||!same(canonicalPool,pool))throw Error('Canonical router runtime or pool changed');
    const gasUsed=uint(receipt.gasUsed,'receipt gas used');
    const effectiveGasPrice=uint(receipt.effectiveGasPrice,'receipt effective gas price');
    if(gasUsed>uint(p.gasLimit,'saved gas')||effectiveGasPrice>uint(p.maxFeePerGas,'saved max fee'))throw Error('Receipt exceeds authorized L2 gas limits');
    const executionFeeWei=gasUsed*effectiveGasPrice;
    const l1FeeWei=uint(receipt.l1Fee,'receipt L1 data fee');
    const operatorFeeWei=await read(gasOracle,'getOperatorFee',[gasUsed],at);
    const totalGasWei=executionFeeWei+l1FeeWei+operatorFeeWei;
    const gas={executionFeeWei:String(executionFeeWei),l1FeeWei:String(l1FeeWei),operatorFeeWei:String(operatorFeeWei),totalGasWei:String(totalGasWei)};
    const settledAt=uint(block.timestamp,'settlement time');
    if(settledAt>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Canonical Base timestamp cannot be represented');
    if(receipt.status==='0x0')return {state:'reverted',txHash,canonicalFinalized:true,blockNumber:String(number),blockHash:receipt.blockHash,settledAt:Number(settledAt),gas};
    if(receipt.status!=='0x1'||!Array.isArray(receipt.logs)||settledAt>uint(p.deadline,'authorized deadline'))throw Error('Malformed or late canonical success receipt');
    const flows=eventList(receipt,usdc,'Transfer').filter(({args})=>same(args.from,owner));
    const paid=unique(flows,'treasury USDC debit');
    const swap=unique(eventList(receipt,pool,'Swap'),'canonical pool swap');
    const wrapped=unique(eventList(receipt,weth,'Transfer').filter(({args})=>same(args.to,router)),'router WETH input');
    const unwrapped=unique(eventList(receipt,weth,'Withdrawal').filter(({args})=>same(args.src,router)),'router WETH withdrawal');
    const approvals=eventList(receipt,usdc,'Approval').filter(({args})=>same(args.owner,owner)&&same(args.spender,router)).sort((x,y)=>x.index<y.index?-1:1);
    if(approvals.length<2||approvals[0].args.value!==amount||approvals.at(-1).args.value!==0n||
      paid.value!==amount||!same(paid.to,pool)||!same(swap.sender,router)||!same(swap.recipient,router)||
      swap.amount1!==amount||swap.amount0>=0n||!same(wrapped.from,pool)||-swap.amount0!==wrapped.value||
      wrapped.value!==unwrapped.wad||unwrapped.wad<minimum)throw Error('Receipt did not prove exact input and same-transaction native ETH delivery');
    const net=unwrapped.wad-totalGasWei;
    return {
      state:'finalized',txHash,canonicalFinalized:true,blockNumber:String(number),blockHash:receipt.blockHash,settledAt:Number(settledAt),recipient:owner,
      inputUsdcAtomic:String(amount),receivedNativeWei:String(unwrapped.wad),netNativeWei:String(net),gas,
      withinSwapGasPolicy:totalGasWei<=uint(p.maxSwapGasWei,'saved gas ceiling')&&totalGasWei*BPS<=minimum*uint(p.feeRatioBps,'saved fee ratio')&&net>0n,
      withinEstimatedSwapGas:totalGasWei<=uint(p.maxEstimatedGasWei,'saved gas estimate'),
    };
  }
  return Object.freeze({quote,prepare,verifyReceipt});
}
