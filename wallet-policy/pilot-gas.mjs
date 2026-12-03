import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Read-only evidence for the two successful pilot transactions. Deployment and failed attempts
// are outside this per-job total. A Base archive RPC must support canonical block-hash reads.
// Pin the SHA-256 of reviewed deployed runtime bytes independently of the evidence RPC.
const chainId = '0x2105';
const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const gasPriceOracle = '0x420000000000000000000000000000000000000f';
const operatorFeeSelector = '0x275aedd2'; // getOperatorFee(uint256)
const treasurySelector = '0x61d027b3'; // treasury()
const expectedStake = 200_000n;
const event = {
  funded: '0xbc55225eebf03c203ca476473cc48671f02484e94c512a159b49c418c95aa2f8',
  closed: '0xba185d3522f44cb51ad2700c4e850468ce7e6741323c3540dc061c0bab3230c9',
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
  authorizationUsed: '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5',
};
const hash = (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const isAddress = (value) => typeof value === 'string' && /^0x(?!0{40}$)[0-9a-f]{40}$/i.test(value);
const same = (value, expected) => typeof value === 'string' && value.toLowerCase() === expected.toLowerCase();

function quantity(value, field) {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(value)) {
    throw Error('Missing or invalid ' + field);
  }
  return BigInt(value);
}

function words(value, count, field) {
  if (typeof value !== 'string' || !(new RegExp('^0x[0-9a-f]{' + count * 64 + '}$', 'i')).test(value)) {
    throw Error('Missing or invalid ' + field);
  }
  return value.slice(2).match(/.{64}/g).map((word) => '0x' + word.toLowerCase());
}

function asAddress(word, field) {
  const [encoded] = words(word, 1, field);
  const address = '0x' + encoded.slice(26);
  if (!/^0x0{24}/.test(encoded) || !isAddress(address)) throw Error('Invalid ' + field);
  return address;
}

function addressTopic(address) {
  return '0x' + address.slice(2).padStart(64, '0');
}

function oneLog(receipt, address, topics, label, matchesData = () => true) {
  const matches = receipt.logs.filter((log) => log.removed !== true &&
    same(log.address, address) && same(log.blockHash, receipt.blockHash) &&
    same(log.transactionHash, receipt.transactionHash) &&
    Array.isArray(log.topics) && log.topics.length === topics.length &&
    topics.every((topic, i) => hash(log.topics[i]) && (topic === null || same(log.topics[i], topic))) &&
    matchesData(log.data));
  if (matches.length !== 1) throw Error('Expected exactly one ' + label + ' log');
  return matches[0];
}

function verifyTransfer(receipt, from, to, value, label) {
  oneLog(receipt, usdc, [event.transfer, addressTopic(from), addressTopic(to)], label,
    (data) => BigInt(words(data, 1, label + ' amount')[0]) === value);
}

function finalizedReceipt(receipt, tx, escrow, finalized) {
  if (!receipt || !same(receipt.transactionHash, tx) || !same(receipt.to, escrow) ||
      !isAddress(receipt.from) || receipt.status !== '0x1' || !hash(receipt.blockHash) ||
      !Array.isArray(receipt.logs)) throw Error('Invalid or unsuccessful pilot receipt: ' + tx);
  if (!['0x0', '0x1', '0x2', '0x4'].includes(receipt.type)) throw Error('Unsupported pilot transaction type');
  if (quantity(receipt.blockNumber, 'receipt block number') > finalized) throw Error('Pilot receipt is not finalized');
}

async function readFee(rpc, receipt, runtimeHash, escrow) {
  const block = { blockHash: receipt.blockHash, requireCanonical: true };
  const gasUsed = quantity(receipt.gasUsed, 'gasUsed');
  const executionFeeWei = gasUsed * quantity(receipt.effectiveGasPrice, 'effectiveGasPrice');
  const l1DataFeeWei = quantity(receipt.l1Fee, 'l1Fee');
  const [canonical, code, opFee] = await Promise.all([
    rpc('eth_getBlockByNumber', [receipt.blockNumber, false]),
    rpc('eth_getCode', [escrow, block]),
    rpc('eth_call', [{ to: gasPriceOracle, data: operatorFeeSelector + gasUsed.toString(16).padStart(64, '0') }, block]),
  ]);
  if (!same(canonical?.hash, receipt.blockHash) || !same(canonical?.number, receipt.blockNumber)) {
    throw Error('Pilot receipt is not on the canonical Base chain');
  }
  if (typeof code !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(code) ||
      !same('0x' + createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex'), runtimeHash)) {
    throw Error('Pilot escrow runtime does not match reviewed deployed code');
  }

  // Use the on-chain OP Stack gas oracle at the receipt block rather than hardcoding a fork's fee formula.
  const operatorFeeWei = BigInt(words(opFee, 1, 'operator fee')[0]);
  return {
    txHash: receipt.transactionHash, blockHash: receipt.blockHash,
    paidBy: receipt.from.toLowerCase(), gasUsed: gasUsed.toString(),
    executionFeeWei: executionFeeWei.toString(), l1DataFeeWei: l1DataFeeWei.toString(),
    operatorFeeWei: operatorFeeWei.toString(),
    totalGasWei: (executionFeeWei + l1DataFeeWei + operatorFeeWei).toString(),
  };
}

export async function verifyPilotGas({ escrow, runtimeHash, jobId, fundingTx, settlementTx }, rpc) {
  if (!isAddress(escrow) || ![runtimeHash, jobId, fundingTx, settlementTx].every(hash) || same(fundingTx, settlementTx)) {
    throw Error('Expected escrow, reviewed runtime SHA-256, job ID and two distinct transaction hashes');
  }
  const [chain, finalized, funding, settlement] = await Promise.all([
    rpc('eth_chainId', []),
    rpc('eth_getBlockByNumber', ['finalized', false]),
    rpc('eth_getTransactionReceipt', [fundingTx]),
    rpc('eth_getTransactionReceipt', [settlementTx]),
  ]);
  if (chain !== chainId || !hash(finalized?.hash)) throw Error('Finalized Base mainnet block required');
  const finalizedNumber = quantity(finalized.number, 'finalized block number');
  for (const [receipt, tx] of [[funding, fundingTx], [settlement, settlementTx]]) {
    finalizedReceipt(receipt, tx, escrow, finalizedNumber);
  }
  const fundHeight = quantity(funding.blockNumber, 'funding block number');
  const settleHeight = quantity(settlement.blockNumber, 'settlement block number');
  if (fundHeight > settleHeight || (fundHeight === settleHeight &&
      quantity(funding.transactionIndex, 'funding transaction index') >= quantity(settlement.transactionIndex, 'settlement transaction index'))) {
    throw Error('Pilot settlement must follow funding');
  }
  const funded = oneLog(funding, escrow, [event.funded, jobId, null, null], 'pilot Funded');
  const buyer = asAddress(funded.topics[2], 'buyer');
  const seller = asAddress(funded.topics[3], 'seller');
  const [stake, terms, deadline] = words(funded.data, 3, 'pilot Funded data');
  if (BigInt(stake) !== expectedStake || BigInt(terms) === 0n || BigInt(deadline) === 0n) {
    throw Error('Pilot funding terms do not match the starter job');
  }
  oneLog(funding, usdc, [event.authorizationUsed, addressTopic(buyer), jobId], 'pilot USDC authorization',
    (data) => data === '0x');
  verifyTransfer(funding, buyer, escrow, expectedStake, 'pilot deposit');

  const closed = oneLog(settlement, escrow, [event.closed, jobId], 'pilot Closed');
  const [passed, settledStake, charge, executionHash, signatureOffset, signatureLength] = words(closed.data, 9, 'pilot Closed data');
  const expectedFee = expectedStake * 250n / 10_000n;
  const signature = '0x' + closed.data.slice(386, 516).toLowerCase();
  if (BigInt(passed) !== 1n || BigInt(settledStake) !== expectedStake || BigInt(charge) !== expectedFee ||
      BigInt(executionHash) === 0n || BigInt(signatureOffset) !== 160n || BigInt(signatureLength) !== 65n ||
      !/^0x[0-9a-f]{128}(?:1b|1c)$/.test(signature) || !/^0+$/.test(closed.data.slice(516))) {
    throw Error('Missing or invalid signed PASS settlement');
  }
  const [fundingGas, settlementGas, treasuryCall] = await Promise.all([
    readFee(rpc, funding, runtimeHash, escrow),
    readFee(rpc, settlement, runtimeHash, escrow),
    rpc('eth_call', [{ to: escrow, data: treasurySelector }, { blockHash: settlement.blockHash, requireCanonical: true }]),
  ]);
  const treasury = asAddress(treasuryCall, 'treasury');
  verifyTransfer(settlement, escrow, treasury, expectedFee, 'pilot treasury fee');
  verifyTransfer(settlement, escrow, seller, expectedStake - expectedFee, 'pilot seller payout');

  return {
    network: 'eip155:8453', escrow, jobId, buyer, seller, treasury,
    payment: { asset: usdc, amountAtomic: expectedStake.toString(), treasuryFeeAtomic: expectedFee.toString(),
      sellerPayoutAtomic: (expectedStake - expectedFee).toString(), executionHash, verifierSignature: signature },
    gas: { currency: 'ETH', funding: fundingGas, settlement: settlementGas,
      totalGasWei: (BigInt(fundingGas.totalGasWei) + BigInt(settlementGas.totalGasWei)).toString(),
      equivalentUsdcAtomic: null },
  };
}

function jsonRpc(url) {
  if (!url) throw Error('Set BASE_RPC_URL to a Base mainnet archive RPC URL');
  return async (method, params) => {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw Error('Base RPC unavailable');
    const body = await response.json();
    if (body?.error || !body || !Object.hasOwn(body, 'result')) throw Error('Base RPC failed: ' + method);
    return body.result;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [escrow, runtimeHash, jobId, fundingTx, settlementTx] = process.argv.slice(2);
  try {
    console.log(JSON.stringify(await verifyPilotGas({
      escrow, runtimeHash, jobId, fundingTx, settlementTx,
    }, jsonRpc(process.env.BASE_RPC_URL?.trim() || 'https://mainnet.base.org')), null, 2));
  } catch (error) {
    console.error('Pilot gas evidence unavailable: ' + error.message);
    process.exitCode = 1;
  }
}
