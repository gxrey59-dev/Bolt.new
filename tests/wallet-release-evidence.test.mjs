import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { costTermsHash, componentLimit, quoteEvidence, reserveEvidence } from '../supabase/functions/rise-wallet-state/evidence.ts';

test('wallet and readback enforce the exact reviewed agreement and its four cost ceilings', async () => {
  const bytes = await readFile(new URL('../wallet-policy/quotes/provider-proposal.json', import.meta.url));
  const terms = JSON.parse(bytes);
  const contract = await readFile(new URL('../wallet-policy/src/BaseJobEscrow.sol', import.meta.url), 'utf8');
  assert.equal('0x' + createHash('sha256').update(bytes).digest('hex'), costTermsHash);
  assert.ok(contract.includes('COST_TERMS_HASH = ' + costTermsHash + ';'));
  assert.ok(contract.includes('MAX_COMPONENT_COST = ' + componentLimit + ';'));
  assert.deepEqual(Object.values(terms.perAcceptedJobAtomic).map(BigInt), Array(4).fill(componentLimit));
  assert.equal(terms.maximumOperatorDebitAtomic, '0');
});
test('signed cost requires the current agreement, external issuer, valid time and on-chain quote sequence', () => {
  const valid={policy:costTermsHash, perComponent:componentLimit,digest:costTermsHash,provider:'0xa',controller:'0xb',
    treasury:'0xc',sequence:1n,expires:100n,cost:4000n};
  assert.equal(quoteEvidence(valid,99n),'signed');
  for (const [change,reason] of [[{policy:null},'terms_mismatch'],[{digest:'wrong'},'terms_mismatch'],
    [{cost:4001n},'terms_mismatch'],[{expires:99n},'expired'],[{provider:'0xC'},'issuer_mismatch'],[{sequence:0n},'unsigned']]) {
    assert.equal(quoteEvidence({...valid,...change},99n),reason);
  }
});
test('only the matching escrow cage counts and the larger reserve requirement governs',()=>{
  const args=['escrow','cage','escrow','usdc','usdc','treasury','treasury'];
  assert.deepEqual(reserveEvidence(...args,100n,5n,60n),{status:'covered',balance:100n,required:100n});
  assert.deepEqual(reserveEvidence(...args,100n,5n,101n),{status:'shortfall',balance:100n,required:101n});
  for(const i of [1,2,4,6]) {
    const mismatch=[...args];mismatch[i]=i===1?'escrow':'wrong';
    assert.equal(reserveEvidence(...mismatch,100n,5n,0n).balance,null);
  }
});
