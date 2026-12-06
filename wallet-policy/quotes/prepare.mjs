import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const starterFeeAtomic = 200_000n * 250n / 10_000n;
const fields = ['execution','verification','network','refund'];
const maxUint64 = 2n ** 64n - 1n;

export function prepareQuote(bytes, escrow, sequence, expires, now = Math.floor(Date.now()/1000)) {
  const proposal = JSON.parse(bytes);
  if (!/^0x[0-9a-f]{40}$/i.test(escrow) || /^0x0{40}$/i.test(escrow) || escrow.toLowerCase() === proposal.asset.toLowerCase()) {
    throw Error('Supply the deployed BaseJobEscrow address');
  }
  if (!/^[1-9][0-9]*$/.test(sequence) || BigInt(sequence)>maxUint64) throw Error('Invalid quote sequence');
  const expiry = Number(expires);
  if (!Number.isSafeInteger(expiry) || expiry <= now || expiry > now+86400) throw Error('Expiry must be within the next 24 hours');
  const caps = proposal.perAcceptedJobAtomic;
  if (proposal.status !== 'unsigned_proposal' || proposal.chainId !== 8453 || proposal.assetDecimals !== 6 ||
      proposal.asset.toLowerCase() !== '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' ||
      fields.some(k=>!/^\d+$/.test(caps[k]) || BigInt(caps[k]) >= 2n**96n) ||
      fields.reduce((total,k)=>total+BigInt(caps[k]),0n) !== BigInt(proposal.maximumTotalAtomic) ||
      BigInt(proposal.maximumTotalAtomic) >= starterFeeAtomic || proposal.maximumOperatorDebitAtomic !== '0') {
    throw Error('Invalid Base USDC proposal or nonpositive margin at the minimum stake');
  }
  return {
    types: {
      EIP712Domain: [{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'},{name:'verifyingContract',type:'address'}],
      CostQuote: [...fields.map(name=>({name,type:'uint96'})),{name:'expiry',type:'uint64'},{name:'evidence',type:'bytes32'},{name:'sequence',type:'uint64'}]
    },
    primaryType:'CostQuote',
    domain:{name:'RISE Job Escrow',version:'1',chainId:8453,verifyingContract:escrow},
    message:{...Object.fromEntries(fields.map(k=>[k,caps[k]])),expiry:String(expiry),
      evidence:'0x'+createHash('sha256').update(bytes).digest('hex'),sequence:String(sequence)}
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bytes=await readFile(new URL('./provider-proposal.json',import.meta.url));
  const [, , escrow, sequence, expiry] = process.argv;
  process.stdout.write(JSON.stringify(prepareQuote(bytes,escrow,sequence,expiry),null,2)+'\n');
}
