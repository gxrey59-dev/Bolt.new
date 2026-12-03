import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { keccak256, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BASE_USDC, CHAIN_ID, MEASUREMENT_FEE, MEASUREMENT_STAKE, MIN_RESERVE_ATOMIC, SEED_WEI,
  normalizePolicy, policyMessage, requireBootstrap, requireOperationalGate,
} from '../wallet-policy/gas-flywheel/gate.mjs';

// MOCK only: deterministic test identities, code, and RPC results. No chain requests.
const entry = (n, size = 64) => `0x${n.toString(16).padStart(size, '0')}`;
const controller = privateKeyToAccount(entry(1));
const otherSigner = privateKeyToAccount(entry(2));
const treasury = entry(3, 40);
const escrow = entry(4, 40);
const reserve = entry(5, 40);
const evidenceSigner = entry(6, 40);
const bootstrapTx = entry(10);
const bootstrapBlockHash = entry(11);
const blockHash = entry(12);
const finalizedHash = entry(13);
const costProof = entry(14);
const code = '0x6080604052';
const runtimeSha256 = '0x' + createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex');
const now = 1_800_000_000;
const cost = 4_000n;
const minReserve = 20n * MEASUREMENT_STAKE;
const locked = pattern => error => error.code === 'FLYWHEEL_LOCKED' && pattern.test(error.message);
const digest = input => keccak256(stringToHex(policyMessage(normalizePolicy(input).policy)));

async function fixture({ signer = controller } = {}) {
  const authorization = {
    chainId: CHAIN_ID, escrow, treasury, runtimeSha256, controller: controller.address, evidenceSigner, bootstrapTx,
    maxSwapAtomic: '1100000', maxSwapGasWei: '1000000', maxBalanceWei: SEED_WEI.toString(), refillBelowWei: '1000000000',
    maxSlippageBps: 50, maxPriceDeviationBps: 120, validFrom: now - 30, validUntil: now + 30,
    signature: '0x' + '00'.repeat(65),
  };
  authorization.signature = await signer.signMessage({ message: policyMessage(normalizePolicy(authorization).policy) });
  const manifest = { verifiedJobs: {
    admission: 'open', chainId: CHAIN_ID, asset: BASE_USDC, escrowWallet: escrow,
    minimumStakeAtomic: MEASUREMENT_STAKE.toString(), feeBps: 250, feeFloorAtomic: MEASUREMENT_FEE.toString(),
    strictPositiveMargin: true, reserveMultiple: 20, concentrationWindowSeconds: 2_592_000,
    paymentInstructions: { scheme: 'rise-escrow-eip3009-v1' }, costUpperBoundAtomic: cost.toString(),
    starterProfile: { status: 'active', tableLimitAtomic: MEASUREMENT_STAKE.toString(),
      rolling24hPerBuyerAtomic: MEASUREMENT_STAKE.toString(), minimumReserveAtomic: minReserve.toString() },
    gasFlywheel: { status: 'enabled', thresholdAtomic: MIN_RESERVE_ATOMIC.toString(), policyDigest: digest(authorization) },
  } };
  const state = {
    chainId: CHAIN_ID, code, reserveUsdc: minReserve,
    head: { number: 100n, hash: blockHash, timestamp: BigInt(now) },
    finalized: { number: 99n, hash: finalizedHash, timestamp: BigInt(now - 2) },
    bootstrapBlock: { number: 96n, hash: bootstrapBlockHash, timestamp: BigInt(now - 10) },
    tx: { hash: bootstrapTx, from: controller.address, to: treasury, value: SEED_WEI, input: '0x',
      chainId: CHAIN_ID, blockNumber: 96n, blockHash: bootstrapBlockHash },
    receipt: { transactionHash: bootstrapTx, from: controller.address, to: treasury, status: 'success',
      blockNumber: 96n, blockHash: bootstrapBlockHash },
    escrow: {
      controller: controller.address, treasury, asset: BASE_USDC, reserve, tableLimit: MEASUREMENT_STAKE,
      dailyWalletLimit: MEASUREMENT_STAKE, MINIMUM_STAKE: MEASUREMENT_STAKE, FEE_BPS: 250n, fee: MEASUREMENT_FEE,
      outstanding: 0n, paused: false, costBound: cost, costExpires: BigInt(now + 15), costEvidence: costProof,
      laneHeld: [false, false, false, false],
    },
  };
  const calls = [];
  const run = (name, get) => async value => { calls.push({ name, value }); return get(value); };
  const client = {
    getChainId: run('getChainId', () => state.chainId),
    getCode: run('getCode', () => state.code),
    getBlock: run('getBlock', ({ blockTag, blockNumber }) => {
      if (blockTag === 'latest' || blockNumber === state.head.number) return state.head;
      if (blockTag === 'finalized' || blockNumber === state.finalized.number) return state.finalized;
      if (blockNumber === state.receipt.blockNumber) return state.bootstrapBlock;
      assert.fail('Unexpected MOCK block query');
    }),
    getTransaction: run('getTransaction', ({ hash }) => { assert.equal(hash, bootstrapTx); return state.tx; }),
    getTransactionReceipt: run('getTransactionReceipt', ({ hash }) => { assert.equal(hash, bootstrapTx); return state.receipt; }),
    readContract: run('readContract', ({ address, functionName, args }) => {
      if (functionName === 'balanceOf') {
        assert.equal(address, BASE_USDC);
        assert.deepEqual(args, [state.escrow.reserve]);
        return state.reserveUsdc;
      }
      assert.equal(address, escrow);
      assert.ok(Object.hasOwn(state.escrow, functionName));
      if (functionName === 'laneHeld') return state.escrow.laneHeld[args[0]];
      if (functionName === 'fee') assert.deepEqual(args, [MEASUREMENT_STAKE]);
      return state.escrow[functionName];
    }),
  };
  const operate = () => requireOperationalGate({ client, authorization, manifest });
  return { authorization, manifest, state, calls, client, operate };
}

test('MOCK gate fails closed before any Base RPC or on-chain reads', async () => {
  const h = await fixture();
  for (const manifest of [undefined, {}, { verifiedJobs: { admission: 'closed' } }]) {
    await assert.rejects(requireOperationalGate({ client: h.client, authorization: null, manifest }), locked(/admission is closed/));
  }
  assert.deepEqual(h.calls, []);
  h.manifest.verifiedJobs.gasFlywheel.policyDigest = entry(99);
  await assert.rejects(h.operate(), locked(/disagrees with the signed policy/));
  assert.deepEqual(h.calls, []);
});

test('MOCK gate accepts only current real EIP-191 approval and canonical bootstrap, with wallet state at one block', async () => {
  const h = await fixture();
  const result = await h.operate();
  assert.equal(result.policy.controller, controller.address.toLowerCase());
  assert.equal(result.policyDigest, digest(h.authorization));
  assert.equal(result.blockNumber, h.state.head.number);
  assert.equal(result.now, now);
  assert.equal(result.reserve, reserve);
  assert.equal(result.bootstrap.chainId, CHAIN_ID);
  assert.equal(result.bootstrap.txHash, bootstrapTx);
  assert.equal(result.bootstrap.amountWei, SEED_WEI.toString());
  assert.equal(result.bootstrap.ledgerKind, 'seed_loan_not_revenue');
  const stateReads = h.calls.filter(({ name }) => name === 'readContract' || name === 'getCode');
  assert.ok(stateReads.length > 10);
  assert.ok(stateReads.every(({ value }) => value.blockNumber === h.state.head.number));
  const bootstrap = await requireBootstrap(h.client, result.policy);
  assert.deepEqual(bootstrap, result.bootstrap);
});

test('MOCK gate rejects forged approvals, changed signed caps, expired approval and mismatched chain', async () => {
  const forged = await fixture({ signer: otherSigner });
  await assert.rejects(forged.operate(), locked(/approval signature/));
  assert.ok(!forged.calls.some(({ name }) => name === 'getTransaction'));

  const changed = await fixture();
  changed.authorization.maxSwapGasWei = '1000001';
  changed.manifest.verifiedJobs.gasFlywheel.policyDigest = digest(changed.authorization);
  await assert.rejects(changed.operate(), locked(/approval signature/));

  const expired = await fixture();
  expired.state.head.timestamp = BigInt(expired.authorization.validUntil);
  await assert.rejects(expired.operate(), locked(/approval is not current/));
  assert.ok(!expired.calls.some(({ name }) => name === 'readContract'));

  const testnet = await fixture();
  testnet.state.chainId = 84532;
  await assert.rejects(testnet.operate(), locked(/requires Base mainnet/));
  assert.deepEqual(testnet.calls.map(c => c.name), ['getChainId']);
});

test('MOCK gate respects Pause All, all four independent holds, exact cap bindings and separate reserve', async () => {
  for (const change of [
    h => { h.state.escrow.paused = true; },
    ...[0, 1, 2, 3].map(i => h => { h.state.escrow.laneHeld[i] = true; }),
    h => { h.state.escrow.fee = 11_000n; },
    h => { h.state.escrow.costExpires = h.state.head.timestamp; },
    h => { h.state.escrow.costBound += 1n; },
    h => { h.state.escrow.reserve = treasury; },
    h => { h.state.escrow.dailyWalletLimit += 1n; },
    h => { h.state.escrow.tableLimit += 1n; h.state.escrow.dailyWalletLimit += 1n; },
    h => { h.state.code = '0x6000'; },
  ]) {
    const h = await fixture();
    change(h);
    await assert.rejects(h.operate(), locked(/wallet controls do not match/));
    assert.ok(!h.calls.some(({ name }) => name === 'getTransaction'));
  }
  for (const change of [h => { h.state.reserveUsdc -= 1n; }, h => { h.state.escrow.outstanding = minReserve + 1n; }]) {
    const h = await fixture();
    change(h);
    await assert.rejects(h.operate(), locked(/reserve underfunded/));
  }
  const declared = await fixture();
  declared.manifest.verifiedJobs.starterProfile.minimumReserveAtomic = (minReserve - 1n).toString();
  await assert.rejects(declared.operate(), locked(/reserve|release gate/));
});

test('MOCK gate rejects failed, stale, mismatched or noncanonical bootstrap rather than treating seed as earnings', async () => {
  for (const change of [
    h => { h.state.tx.value = SEED_WEI + 1n; },
    h => { h.state.tx.input = '0x00'; },
    h => { h.state.tx.to = reserve; },
    h => { h.state.tx.blockNumber += 1n; },
    h => { h.state.tx.blockHash = entry(90); },
    h => { h.state.receipt.status = 'reverted'; },
    h => { h.state.finalized.number = h.state.receipt.blockNumber - 1n; },
    h => { h.state.bootstrapBlock.hash = entry(91); },
    h => { h.state.bootstrapBlock.number -= 1n; },
    h => { h.state.bootstrapBlock.timestamp = BigInt(h.authorization.validFrom - 1); },
    h => { h.state.bootstrapBlock.timestamp = BigInt(h.authorization.validUntil); },
  ]) {
    const h = await fixture();
    change(h);
    await assert.rejects(requireBootstrap(h.client, normalizePolicy(h.authorization).policy), locked(/bootstrap/i));
  }
});
