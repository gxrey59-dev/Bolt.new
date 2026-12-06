import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesClosed } from '../src/features/master/receipt.ts';
test('receipt must match the pinned escrow, job, verdict, stake, fee, execution hash and signature',()=>{
  const hex=n=>n.toString(16).padStart(64,'0');
  const escrow='0x'+'a'.repeat(40);
  const job={id:'0x'+'1'.repeat(64),verifierVerdict:'PASS',amountAtomic:5000000,feeAtomic:125000,executionHash:'0x'+'2'.repeat(64),receiptSignature:'0x'+'3'.repeat(130)};
  const log={address:escrow,topics:['0xba185d3522f44cb51ad2700c4e850468ce7e6741323c3540dc061c0bab3230c9',job.id],
    data:'0x'+hex(1)+hex(5000000)+hex(125000)+job.executionHash.slice(2)+hex(160)+hex(65)+job.receiptSignature.slice(2).padEnd(192,'0')};
  assert.equal(matchesClosed(log,job,escrow),true);
  for(const changes of [{verifierVerdict:'FAIL'},{feeAtomic:0},{amountAtomic:1},{receiptSignature:'0x1234'},{id:'other'}])assert.equal(matchesClosed(log,{...job,...changes},escrow),false);
  assert.equal(matchesClosed({...log,removed:true},job,escrow),false);
  assert.equal(matchesClosed(log,job,'0x'+'b'.repeat(40)),false);
});
