import { createPublicClient, encodeFunctionData, decodeEventLog, formatEther, fallback, http, isAddressEqual, parseAbi, zeroAddress, type Address, type Hash, type Log } from 'viem';
import { base } from 'viem/chains';

const client = createPublicClient({ chain: base, transport: fallback([
  http('https://base-rpc.publicnode.com', { timeout: 6000, retryCount: 0 }),
  http('https://mainnet.base.org', { timeout: 6000, retryCount: 0 }),
], { retryCount: 0 }) });
const seaport: Address = '0x0000000000000068f116a894984e2db1123eb395';
const nftAbi = parseAbi([
  'event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)',
  'function supportsInterface(bytes4 id) view returns (bool)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function royaltyInfo(uint256 tokenId,uint256 salePrice) view returns (address,uint256)',
]);
const marketAbi = parseAbi([
  'struct SpentItem { uint8 itemType; address token; uint256 identifier; uint256 amount; }',
  'struct ReceivedItem { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }',
  'event OrderFulfilled(bytes32 orderHash,address indexed offerer,address indexed zone,address recipient,SpentItem[] offer,ReceivedItem[] consideration)',
]);

export function decodeNftEvidence(logs: Pick<Log,'address'|'topics'|'data'>[]) {
  const transfers = logs.flatMap(log => {
    try {
      const { args } = decodeEventLog({ abi: nftAbi, eventName: 'Transfer', topics: log.topics, data: log.data, strict: true });
      return [{ contract: log.address, ...args }];
    } catch { return []; }
  });
  const sales = logs.flatMap(log => {
    if (!isAddressEqual(log.address, seaport)) return [];
    try {
      const { args } = decodeEventLog({ abi: marketAbi, eventName: 'OrderFulfilled', topics: log.topics, data: log.data, strict: true });
      const item = args.offer[0];
      if (args.offer.length !== 1 || item.itemType !== 2 || item.amount !== 1n || !args.consideration.length ||
          args.consideration.some(c => c.itemType !== 0 || !isAddressEqual(c.token,zeroAddress) || c.identifier !== 0n) ||
          isAddressEqual(args.offerer, args.recipient) || isAddressEqual(args.recipient,zeroAddress)) return [];
      const transfer = transfers.find(t => isAddressEqual(t.contract,item.token) && t.tokenId === item.identifier &&
        isAddressEqual(t.from,args.offerer) && isAddressEqual(t.to,args.recipient));
      if (!transfer) return [];
      const paidTo = (addr: Address) => args.consideration.reduce((n,c)=>n+(isAddressEqual(addr,c.recipient)?c.amount:0n),0n);
      const gross = args.consideration.reduce((n,c)=>n+c.amount,0n);
      if (paidTo(args.offerer) <= 0n) return [];
      return [{ ...transfer, orderHash: args.orderHash, gross, sellerProceeds: paidTo(args.offerer), paidTo }];
    } catch { return []; }
  });
  return { transfers, sales };
}

export type NftEvidenceRow = { contract: Address; token: string; recipient: Address; seller?: Address; amount?: string; proceeds?: string; royalty?: string };

export async function readNftReceipt(hash: Hash, mode: 'mint'|'sales'): Promise<NftEvidenceRow[]> {
  const [chain, receipt, finalized] = await Promise.all([client.getChainId(),client.getTransactionReceipt({hash}),client.getBlock({blockTag:'finalized'})]);
  if (chain !== base.id || receipt.transactionHash !== hash.toLowerCase() || receipt.status !== 'success' || receipt.blockNumber > finalized.number) {
    throw Error('A successful finalized Base transaction is required.');
  }
  const at = receipt.blockNumber;
  const canonical = await client.getBlock({blockNumber:at});
  if (canonical.hash !== receipt.blockHash) throw Error('The receipt does not match the canonical Base block.');
  const { sales, transfers } = decodeNftEvidence(receipt.logs);
  const candidates = mode === 'sales' ? sales.map(t=>({ transfer:t, sale:t })) : transfers
    .filter(t=>isAddressEqual(t.from,zeroAddress) && !isAddressEqual(t.to,zeroAddress))
    .map(t=>({transfer:t,sale:null}));
  if (candidates.length > 32) throw Error('This batch exceeds the 32-item inspection limit.');
  const rows: NftEvidenceRow[] = [];
  for (const {transfer:t, sale} of candidates) {
    const read = { address:t.contract, abi:nftAbi, blockNumber:at } as const;
    // Seaport's ERC-721 order and its matching transfer establish the token type for sales.
    if (!sale && !await client.readContract({...read,functionName:'supportsInterface',args:['0x80ac58cd']})) continue;
    const row: NftEvidenceRow = { contract:t.contract,token:t.tokenId.toString(),recipient:t.to };
    if (sale) {
      row.seller=t.from; row.amount=formatEther(sale.gross); row.proceeds=formatEther(sale.sellerProceeds);
      row.royalty='Unverified';
      try {
        if (await client.readContract({...read,functionName:'supportsInterface',args:['0x2a55205a']})) {
          const [payee,amount]=await client.readContract({...read,functionName:'royaltyInfo',args:[t.tokenId,sale.gross]});
          if (amount>0n && !isAddressEqual(payee,t.from) && sale.paidTo(payee)===amount) row.royalty=formatEther(amount)+' ETH matches the on-chain royalty quote';
        }
      } catch { /* A missing historical royalty quote leaves that amount unverified. */ }
    }
    rows.push(row);
  }
  return rows;
}

const creatorAbi = parseAbi([
  'function owner() view returns (address)',
  'function mintBase(address to,string uri) returns (uint256)',
]);

export async function prepareCreatorMint(collection: Address, owner: Address, recipient: Address, uri: string) {
  if (isAddressEqual(collection,zeroAddress) || isAddressEqual(recipient,zeroAddress)) throw Error('A nonzero creator contract and recipient are required.');
  if (!(uri.startsWith('ipfs://') || uri.startsWith('https://')) || !uri.slice(uri.indexOf('://')+3) || /\s/.test(uri) || uri.length > 2048) {
    throw Error('Provide an HTTPS or IPFS metadata URI.');
  }
  const block = await client.getBlock({blockTag:'latest'});
  if (await client.getChainId() !== base.id) throw Error('Base network unavailable.');
  const actualOwner=await client.readContract({address:collection,abi:creatorAbi,functionName:'owner',blockNumber:block.number});
  if (!isAddressEqual(owner,actualOwner)) throw Error('This collection does not report the configured RISE wallet as its owner.');
  const erc721=await client.readContract({address:collection,abi:nftAbi,functionName:'supportsInterface',args:['0x80ac58cd'],blockNumber:block.number});
  if (!erc721) throw Error('Collection does not report ERC-721 support.');
  const call={address:collection,abi:creatorAbi,functionName:'mintBase',args:[recipient,uri],account:owner} as const;
  await client.simulateContract({...call,blockNumber:block.number});
  const gas=await client.estimateContractGas(call);
  return {chainId:base.id,from:owner,to:collection,value:'0x0',data:encodeFunctionData(call),estimatedGas:gas.toString(),checkedBlock:block.number.toString()};
}
