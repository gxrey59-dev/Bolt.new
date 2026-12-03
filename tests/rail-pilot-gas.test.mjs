import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { privateKeyToAccount } from 'viem/accounts';
import { verifyPilotGas, readFinalizedBaseGas } from '../wallet-policy/pilot-gas.mjs';

const address = (byte) => '0x' + byte.repeat(40);
const hash = (byte) => '0x' + byte.repeat(64);
const word = (value) => typeof value === 'string'
  ? value.slice(2).padStart(64, '0')
  : BigInt(value).toString(16).padStart(64, '0');
const encoded = (...values) => '0x' + values.map(word).join('');
const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const sepoliaUsdc = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const escrow = address('1');
const buyer = address('2');
const seller = address('3');
const treasury = address('4');
const relayer = address('5');
const code = '0x6080604052';
const runtimeHash = '0x' + createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex');
const fundHash = hash('a');
const settleHash = hash('b');
const fundingBlock = hash('c');
const settlementBlock = hash('d');
const job = hash('e');
const execution = hash('f');
const signature = '0x' + '99'.repeat(64) + '1b';
// Fixed synthetic EIP-712 test vector. This is not used by any wallet or signer.
const verifier = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const measurementSignature = '0x3d7b22e457b45f2960481160c42696bab4b7d9cd5365cf87fe4e29e865876d620479eb4edca732a32dc7b86e6c318b83dd211939903d6ec666aeb60bfe7f3c3d1c';
const fundedTopic = '0xbc55225eebf03c203ca476473cc48671f02484e94c512a159b49c418c95aa2f8';
const closedTopic = '0xba185d3522f44cb51ad2700c4e850468ce7e6741323c3540dc061c0bab3230c9';
const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const authorizationTopic = '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5';
const args = { escrow, runtimeHash, jobId: job, fundingTx: fundHash, settlementTx: settleHash };
const measurementArgs = { ...args, profile: 'measurement-v1', expectedTerms: job };

function receipt(blockNumber, blockHash, txHash, logs) {
  return {
    blockNumber, blockHash, transactionHash: txHash, status: '0x1', type: '0x2', from: relayer, to: escrow,
    transactionIndex: '0x0', gasUsed: '0x100', effectiveGasPrice: '0x1000', l1Fee: '0x10000',
    logs: logs.map((log) => ({ ...log, blockHash, transactionHash: txHash, removed: false })),
  };
}
const transfer = (from, to, amount, asset = usdc) => ({
  address: asset, topics: [transferTopic, encoded(from), encoded(to)], data: encoded(amount),
});

function harness({ stake = 200_000n, fee = 5_000n, signatureBytes = signature, asset = usdc, outcome = 'pass' } = {}) {
  const refund = outcome === 'refund';
  const funding = receipt('0x10', fundingBlock, fundHash, [
    { address: escrow, topics: [fundedTopic, job, encoded(buyer), encoded(seller)], data: encoded(stake, job, 1000) },
    { address: asset, topics: [authorizationTopic, encoded(buyer), job], data: '0x' },
    transfer(buyer, escrow, stake, asset),
  ]);
  const settlement = receipt('0x11', settlementBlock, settleHash, [
    ...(refund ? [transfer(escrow, buyer, stake, asset)]
      : [transfer(escrow, treasury, fee, asset), transfer(escrow, seller, stake - fee, asset)]),
    { address: escrow, topics: [closedTopic, job],
      data: encoded(refund ? 0 : 1, stake, refund ? 0 : fee, execution, 160, 65) + signatureBytes.slice(2).padEnd(192, '0') },
  ]);
  const updated = { chain: '0x2105', finalized: '0x11', canonical: settlementBlock, operator: encoded(64), code,
    verifier, fee, timestamp: '0x1f4', escrowBalance: 0n };
  const calls = [];
  const rpc = async (method, params) => {
    calls.push([method, params]);
    if (method === 'eth_chainId') return updated.chain;
    if (method === 'eth_getTransactionReceipt') return params[0] === fundHash ? funding : settlement;
    if (method === 'eth_getBlockByNumber') return params[0] === 'finalized'
      ? { hash: settlementBlock, number: updated.finalized }
      : { hash: params[0] === '0x10' ? fundingBlock : updated.canonical, number: params[0], timestamp: updated.timestamp };
    if (method === 'eth_getCode') return updated.code;
    if (method === 'eth_call') {
      if (params[0].to === sepoliaUsdc && params[0].data === '0x70a08231' + word(escrow)) return encoded(updated.escrowBalance);
      if (params[0].to !== escrow) return updated.operator;
      if (params[0].data === '0x61d027b3') return encoded(treasury);
      if (params[0].data === '0x2b7ac3f3') return encoded(updated.verifier);
      if (params[0].data === '0xe147a8af' + word(stake)) return encoded(updated.fee);
    }
    throw Error('Unexpected RPC read ' + method);
  };
  return { rpc, funding, settlement, updated, calls };
}

const measurementHarness = (input = {}) => harness({ stake: 440_000n, fee: 20_000n, signatureBytes: measurementSignature, ...input });

test('reads exact L2 execution, L1 data and operator gas against canonical Base receipt blocks', async () => {
  const h = harness();
  const evidence = await verifyPilotGas(args, h.rpc);
  assert.deepEqual(evidence.payment, {
    asset: usdc, amountAtomic: '200000', sellerPayoutAtomic: '195000', treasuryFeeAtomic: '5000',
    executionHash: execution, verifierSignature: signature,
  });
  assert.deepEqual(evidence.gas.funding, {
    txHash: fundHash, blockHash: fundingBlock, paidBy: relayer, gasUsed: '256',
    executionFeeWei: '1048576', l1DataFeeWei: '65536', operatorFeeWei: '64', totalGasWei: '1114176',
  });
  assert.equal(evidence.gas.totalGasWei, '2228352');
  assert.equal(evidence.gas.equivalentUsdcAtomic, null);
  assert.equal(evidence.profile, undefined);
  assert.equal(evidence.verifier, undefined);
  assert.equal(evidence.terms, undefined);
  for (const [method, params] of h.calls) {
    if (method === 'eth_call' || method === 'eth_getCode') {
      assert.deepEqual(params[1], { blockHash: params[1].blockHash, requireCanonical: true });
      assert.ok([fundingBlock, settlementBlock].includes(params[1].blockHash));
    }
  }
});

test('refuses different networks, noncanonical or unfinalized receipts, and nonmatching escrow runtime', async () => {
  for (const [update, message] of [
    [{ chain: '0x1' }, /Base mainnet/],
    [{ finalized: '0x10' }, /not finalized/],
    [{ canonical: hash('0') }, /canonical Base chain/],
    [{ code: '0x6000' }, /does not match reviewed deployed code/],
  ]) {
    const h = harness();
    Object.assign(h.updated, update);
    await assert.rejects(verifyPilotGas(args, h.rpc), message);
  }
});

test('refuses missing L1 or operator fee evidence instead of reporting a low or estimated gas total', async () => {
  const h = harness();
  delete h.funding.l1Fee;
  await assert.rejects(verifyPilotGas(args, h.rpc), /l1Fee/);
  const invalid = harness();
  invalid.updated.operator = '0x';
  await assert.rejects(verifyPilotGas(args, invalid.rpc), /operator fee/);
});

test('requires exact USDC moves, signed PASS and distinct canonical funding and settlement', async () => {
  const wrongFee = harness();
  wrongFee.settlement.logs[0].data = encoded(4_999n);
  await assert.rejects(verifyPilotGas(args, wrongFee.rpc), /treasury fee/);
  const noAuth = harness();
  noAuth.funding.logs[1].topics[2] = hash('7');
  await assert.rejects(verifyPilotGas(args, noAuth.rpc), /USDC authorization/);
  const unsigned = harness();
  unsigned.settlement.logs[2].data = unsigned.settlement.logs[2].data.slice(0, 514) + '00' + '0'.repeat(62);
  await assert.rejects(verifyPilotGas(args, unsigned.rpc), /signed PASS/);
  const altered = harness();
  altered.settlement.logs[2].address = seller;
  await assert.rejects(verifyPilotGas(args, altered.rpc), /pilot Closed/);
  await assert.rejects(verifyPilotGas({ ...args, fundingTx: settleHash }, harness().rpc), /two distinct/);
});

test('does not reward a gas-free deposit receipt or reverted settlement', async () => {
  const free = harness();
  free.funding.type = '0x7e';
  await assert.rejects(verifyPilotGas(args, free.rpc), /transaction type/);
  const reverted = harness();
  reverted.settlement.status = '0x0';
  await assert.rejects(verifyPilotGas(args, reverted.rpc), /unsuccessful/);
});

test('only an explicit Sepolia run reports native test USDC and SANDBOX evidence', async () => {
  const h = harness();
  const testUsdc = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
  h.updated.chain = '0x14a34';
  for (const receipt of [h.funding, h.settlement]) {
    for (const log of receipt.logs) if (log.address === usdc) log.address = testUsdc;
  }
  await assert.rejects(verifyPilotGas(args, h.rpc), /Base mainnet/);
  const evidence = await verifyPilotGas({ ...args, network: 'sepolia' }, h.rpc);
  assert.equal(evidence.network, 'eip155:84532');
  assert.equal(evidence.environment, 'SANDBOX');
  assert.equal(evidence.payment.asset, testUsdc);
  assert.equal(evidence.gas.equivalentUsdcAtomic, null);
  h.funding.logs[1].address = usdc;
  await assert.rejects(verifyPilotGas({ ...args, network: 'sepolia' }, h.rpc), /USDC authorization/);
});

test('receipt-only smoke checks Base finality and gas without producing a settled-job result', async () => {
  const h = harness();
  h.updated.chain = '0x14a34';
  h.funding.logs = [];
  const evidence = await readFinalizedBaseGas({ tx: fundHash, network: 'sepolia' }, h.rpc);
  assert.equal(evidence.evidence, 'receipt_fee_only');
  assert.equal(evidence.environment, 'SANDBOX');
  assert.equal(evidence.gas.totalGasWei, '1114176');
  assert.equal(evidence.payment, undefined);
  assert.equal(evidence.jobId, undefined);
  assert.ok(!h.calls.some(([method]) => method === 'eth_getCode'));
  await assert.rejects(readFinalizedBaseGas({ tx: fundHash, network: 'ethereum' }, h.rpc), /mainnet or sepolia/);
});

test('deployment gas cannot be attributed to an unrelated transaction', async () => {
  const h = harness();
  h.updated.chain = '0x14a34';
  const deploymentArgs = { tx: fundHash, network: 'sepolia', deployedContract: escrow, runtimeHash };
  await assert.rejects(readFinalizedBaseGas(deploymentArgs, h.rpc), /not the creation transaction/);
  Object.assign(h.funding, { to: null, contractAddress: escrow });
  const evidence = await readFinalizedBaseGas(deploymentArgs, h.rpc);
  assert.equal(evidence.deployedContract, escrow);
  assert.equal(evidence.gas.txHash, fundHash);
  h.updated.code = '0x6000';
  await assert.rejects(readFinalizedBaseGas(deploymentArgs, h.rpc), /reviewed deployed code/);
});

test('measurement-v1 authenticates the report and floor-priced transfers under the pinned Base escrow', async () => {
  const h = measurementHarness();
  const proof = await verifyPilotGas(measurementArgs, h.rpc);
  assert.equal(proof.profile, 'measurement-v1');
  assert.equal(proof.verifier, verifier);
  assert.equal(proof.terms, job);
  assert.equal(proof.settledAt, '1970-01-01T00:08:20.000Z');
  assert.deepEqual(proof.payment, {
    asset: usdc, amountAtomic: '440000', sellerPayoutAtomic: '420000', treasuryFeeAtomic: '20000',
    executionHash: execution, verifierSignature: measurementSignature,
  });
  assert.equal(proof.external, undefined);
  for (const selector of ['0x2b7ac3f3', '0xe147a8af' + word(440_000n)]) {
    const call = h.calls.find(([method, params]) => method === 'eth_call' && params[0].data === selector);
    assert.deepEqual(call?.[1], [{ to: escrow, data: selector }, { blockHash: settlementBlock, requireCanonical: true }]);
  }
});

test('measurement-v1 rejects wrong chain, missing/changed terms, legacy amounts, and percentage-only fees', async () => {
  await assert.rejects(verifyPilotGas({ ...measurementArgs, network: 'sepolia' }, measurementHarness().rpc), /Base mainnet/);
  await assert.rejects(verifyPilotGas({ ...measurementArgs, expectedTerms: undefined }, measurementHarness().rpc), /reviewed terms/);
  await assert.rejects(verifyPilotGas({ ...measurementArgs, expectedTerms: hash('7') }, measurementHarness().rpc), /reviewed terms/);
  await assert.rejects(verifyPilotGas(args, measurementHarness().rpc), /funding terms/);
  await assert.rejects(verifyPilotGas(measurementArgs, harness().rpc), /funding terms/);
  await assert.rejects(verifyPilotGas(measurementArgs, measurementHarness({ fee: 11_000n }).rpc), /signed PASS/);
});

test('measurement-v1 rejects a mismatched verifier, altered signed data, and inconsistent on-chain fee', async () => {
  const wrongVerifier = measurementHarness();
  wrongVerifier.updated.verifier = seller;
  await assert.rejects(verifyPilotGas(measurementArgs, wrongVerifier.rpc), /report signer/);
  const wrongHash = measurementHarness();
  wrongHash.settlement.logs[2].data = encoded(1, 440_000n, 20_000n, hash('6'), 160, 65) + measurementSignature.slice(2).padEnd(192, '0');
  await assert.rejects(verifyPilotGas(measurementArgs, wrongHash.rpc), /report signer/);
  const highS = measurementHarness({ signatureBytes: signature });
  await assert.rejects(verifyPilotGas(measurementArgs, highS.rpc), /low s/);
  const wrongOnChainFee = measurementHarness();
  wrongOnChainFee.updated.fee = 11_000n;
  await assert.rejects(verifyPilotGas(measurementArgs, wrongOnChainFee.rpc), /escrow fee/);
  const late = measurementHarness();
  late.updated.timestamp = '0x3e9';
  await assert.rejects(verifyPilotGas(measurementArgs, late.rpc), /block timestamp/);
});

const sepoliaMeasurementArgs = outcome => ({ ...args, network: 'sepolia', profile: 'measurement-sepolia-v1', expectedTerms: job, outcome });
async function sepoliaMeasurementHarness(outcome) {
  // Synthetic signature on a mocked chain only. The key is unrelated to all actual RISE wallet roles.
  const mockSigner = privateKeyToAccount(hash('9'));
  const signatureBytes = await mockSigner.signTypedData({
    domain: { name: 'RISE Job Escrow', version: '1', chainId: 84532, verifyingContract: escrow },
    primaryType: 'Report',
    types: { Report: [
      ['job', 'bytes32'], ['buyer', 'address'], ['seller', 'address'], ['stake', 'uint96'],
      ['terms', 'bytes32'], ['passed', 'bool'], ['executionHash', 'bytes32'],
    ].map(([name, type]) => ({ name, type })) },
    message: { job, buyer, seller, stake: 440_000n, terms: job, passed: outcome === 'pass', executionHash: execution },
  });
  const h = measurementHarness({ asset: sepoliaUsdc, outcome, signatureBytes });
  Object.assign(h.updated, { chain: '0x14a34', verifier: mockSigner.address.toLowerCase() });
  return h;
}

test('measurement-sepolia-v1 confirms same terms, typed PASS/refund, exact token payouts and empty escrow', async () => {
  for (const outcome of ['pass', 'refund']) {
    const h = await sepoliaMeasurementHarness(outcome);
    const evidence = await verifyPilotGas(sepoliaMeasurementArgs(outcome), h.rpc);
    assert.equal(evidence.environment, 'SANDBOX');
    assert.equal(evidence.profile, 'measurement-sepolia-v1');
    assert.equal(evidence.escrowBalanceAtomic, '0');
    assert.equal(evidence.outcome, outcome);
    assert.equal(evidence.payment.asset, sepoliaUsdc);
    assert.equal(evidence.payment.amountAtomic, '440000');
    assert.equal(evidence.payment.refundAtomic, outcome === 'refund' ? '440000' : '0');
    assert.equal(evidence.payment.treasuryFeeAtomic, outcome === 'refund' ? '0' : '20000');
    assert.equal(evidence.payment.sellerPayoutAtomic, outcome === 'refund' ? '0' : '420000');
    assert.deepEqual(h.calls.find(([method, params]) => method === 'eth_call' && params[0].to === sepoliaUsdc)?.[1], [
      { to: sepoliaUsdc, data: '0x70a08231' + word(escrow) }, { blockHash: settlementBlock, requireCanonical: true },
    ]);
    h.updated.escrowBalance = 1n;
    await assert.rejects(verifyPilotGas(sepoliaMeasurementArgs(outcome), h.rpc), /zero test USDC/);
  }
});

test('measurement-sepolia-v1 rejects wrong outcome, short refunds, extraneous transfers and prod use', async () => {
  const h = await sepoliaMeasurementHarness('refund');
  await assert.rejects(verifyPilotGas(sepoliaMeasurementArgs('pass'), h.rpc), /signed PASS/);
  await assert.rejects(verifyPilotGas({ ...sepoliaMeasurementArgs('refund'), network: 'mainnet' }, h.rpc), /profile/);
  h.settlement.logs[0].data = encoded(439999);
  await assert.rejects(verifyPilotGas(sepoliaMeasurementArgs('refund'), h.rpc), /buyer refund/);
  h.settlement.logs[0].data = encoded(440000);
  h.settlement.logs.push({
    ...transfer(escrow, treasury, 1, sepoliaUsdc), blockHash: settlementBlock, transactionHash: settleHash, removed: false,
  });
  await assert.rejects(verifyPilotGas(sepoliaMeasurementArgs('refund'), h.rpc), /other than the original buyer/);
});
