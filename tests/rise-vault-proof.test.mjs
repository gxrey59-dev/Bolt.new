import test from 'node:test';
import assert from 'node:assert/strict';
import { AWAITING_FINALITY, BASE_USDC, TRANSFER, verifyPayment } from '../supabase/functions/vault-finance/payment-proof.ts';

const payer='0x'+'1'.repeat(40), recipient='0x'+'2'.repeat(40);
const hash='0x'+'3'.repeat(64), blockHash='0x'+'4'.repeat(64);
const item={payer,recipient,amount:123,created_at:0};
const topic = (addr) => '0x' + addr.slice(2).padStart(64, '0');
const word = (n) => '0x' + n.toString(16).padStart(64, '0');
function fixture({ token=BASE_USDC, amount=item.amount, finalized=false } = {}) {
  return async (method, params) => {
    if (method === 'eth_chainId') return '0x2105';
    if (method === 'eth_getTransactionReceipt') return {
      status:'0x1', transactionHash:hash, blockHash, blockNumber:'0x3',
      logs:[{address:token, topics:[TRANSFER,topic(payer),topic(recipient)], data:word(amount)}],
    };
    if (params[0] === 'finalized') return {number: finalized ? '0x4' : '0x2'};
    return {hash:blockHash,number:'0x3',timestamp:'0x5'};
  };
}

test('only an exact canonical USDC payout can lock a pending hash', async () => {
  assert.equal(await verifyPayment(fixture(), item, hash), AWAITING_FINALITY);
  assert.match(await verifyPayment(fixture({token: payer}), item, hash), /No unique USDC transfer/);
  assert.match(await verifyPayment(fixture({amount: 124}), item, hash), /No unique USDC transfer/);
  assert.equal(await verifyPayment(fixture({finalized: true}), item, hash), null);
});
