import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeAbiParameters, encodeEventTopics, parseAbi, parseAbiParameters, zeroAddress, type Address, type Hex} from 'viem';
import {decodeNftEvidence} from '../src/features/master/nftReceipts.ts';
const seller: Address='0x1111111111111111111111111111111111111111';
const buyer: Address='0x2222222222222222222222222222222222222222';
const collection: Address='0x3333333333333333333333333333333333333333';
const seaport: Address='0x0000000000000068f116a894984e2db1123eb395';
const abi=parseAbi(['struct S { uint8 itemType; address token; uint256 identifier; uint256 amount; }','struct R { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }','event OrderFulfilled(bytes32 orderHash,address indexed offerer,address indexed zone,address recipient,S[] offer,R[] consideration)','event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)']);
const topics=(eventName:'OrderFulfilled'|'Transfer',args:Record<string,unknown>)=>encodeEventTopics({abi,eventName,args}) as [Hex,...Hex[]];
const transfer={address:collection,data:'0x' as Hex,topics:topics('Transfer',{from:seller,to:buyer,tokenId:7n})};
const order={address:seaport,topics:topics('OrderFulfilled',{offerer:seller,zone:zeroAddress}),data:encodeAbiParameters(parseAbiParameters('bytes32,address,(uint8,address,uint256,uint256)[],(uint8,address,uint256,uint256,address)[]'),['0x'+'1'.repeat(64) as Hex,buyer,[[2,collection,7n,1n]],[[0,zeroAddress,0n,95n,seller],[0,zeroAddress,0n,5n,collection]]])};
test('Seaport sale requires the pinned exchange and a matching settled token transfer',()=>{
 const [sale]=decodeNftEvidence([order,transfer]).sales;
 assert.equal(sale.gross,100n);assert.equal(sale.sellerProceeds,95n);
 assert.equal(decodeNftEvidence([order]).sales.length,0);
 assert.equal(decodeNftEvidence([{...order,address:buyer},transfer]).sales.length,0);
 assert.equal(decodeNftEvidence([order,{...transfer,address:buyer}]).sales.length,0);
});
