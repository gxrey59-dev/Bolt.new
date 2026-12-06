import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { prepareQuote } from '../wallet-policy/quotes/prepare.mjs';
const bytes = await readFile(new URL('../wallet-policy/quotes/provider-proposal.json',import.meta.url));
const contract = '0x'+ 'ab'.repeat(20);
test('provider proposal binds its exact bytes, escrow, sequence and expiry without a signature',()=>{
  const payload=prepareQuote(bytes,contract,'1',1001,1000);
  assert.equal(payload.domain.verifyingContract,contract);
  assert.equal(payload.domain.chainId,8453);
  assert.equal(payload.message.sequence,'1');
  assert.match(payload.message.evidence,/^0x[0-9a-f]{64}$/);
  assert.notEqual(prepareQuote(Buffer.concat([bytes,Buffer.from('\n')]),contract,'1',1001,1000).message.evidence,payload.message.evidence);
  assert.equal(payload.signature,undefined);
});
test('proposed all-in costs sum to 4000 atomic with zero operator debit',()=>{
  const p=JSON.parse(bytes);
  assert.equal(Object.values(p.perAcceptedJobAtomic).reduce((s,v)=>s+BigInt(v),0n),4000n);
  assert.equal(p.maximumOperatorDebitAtomic,'0');
  const noMargin={...p,maximumTotalAtomic:'5000',perAcceptedJobAtomic:{...p.perAcceptedJobAtomic,refund:'2000'}};
  assert.throws(()=>prepareQuote(JSON.stringify(noMargin),contract,'1',1001,1000),/nonpositive margin/);
  assert.throws(()=>prepareQuote(JSON.stringify({...p,maximumTotalAtomic:'1'}),contract,'1',1001,1000));
});
test('signing request rejects the token contract, zero address, expired or overlong offers and sequence overflow',()=>{
  for(const addr of ['0x'+'0'.repeat(40),JSON.parse(bytes).asset])assert.throws(()=>prepareQuote(bytes,addr,'1',1001,1000));
  for(const expiry of [999,1000,87401])assert.throws(()=>prepareQuote(bytes,contract,'1',expiry,1000));
  for(const sequence of ['0','42x',(2n**64n).toString()])assert.throws(()=>prepareQuote(bytes,contract,sequence,1001,1000));
});
