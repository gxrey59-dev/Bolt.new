import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Read-only evidence for the two successful pilot transactions. Deployment and failed attempts
// are outside this per-job total. A Base archive RPC must support canonical block-hash reads.
// Pin the SHA-256 of reviewed deployed runtime bytes independently of the evidence RPC.
const networks = {
  mainnet: {
    chainId: '0x2105', network: 'eip155:8453', chainName: 'Base mainnet', environment: 'MAINNET',
    rpcUrl: 'https://mainnet.base.org', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  },
  sepolia: {
    chainId: '0x14a34', network: 'eip155:84532', chainName: 'Base Sepolia', environment: 'SANDBOX',
    rpcUrl: 'https://sepolia.base.org', usdc: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
  },
};
const gasPriceOracle = '0x420000000000000000000000000000000000000f';
const operatorFeeSelector = '0x275aedd2'; // getOperatorFee(uint256)
const treasurySelector = '0x61d027b3'; // treasury()
const verifierSelector = '0x2b7ac3f3'; // verifier()
const feeSelector = '0xe147a8af'; // fee(uint96)
const balanceOfSelector = '0x70a08231'; // balanceOf(address)
const legacyStake = 200_000n;
export const measurementProfile = 'measurement-v1';
export const sepoliaMeasurementProfile = 'measurement-sepolia-v1';
const measurementStake = 440_000n;
const measurementFloor = 20_000n;
const feeBps = 250n;
const secp256k1HalfOrder = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const reportTypes = { Report: [
  { name: 'job', type: 'bytes32' }, { name: 'buyer', type: 'address' }, { name: 'seller', type: 'address' },
  { name: 'stake', type: 'uint96' }, { name: 'terms', type: 'bytes32' }, { name: 'passed', type: 'bool' },
  { name: 'executionHash', type: 'bytes32' },
] };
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

function verifyTransfer(receipt, usdc, from, to, value, label) {
  oneLog(receipt, usdc, [event.transfer, addressTopic(from), addressTopic(to)], label,
    (data) => BigInt(words(data, 1, label + ' amount')[0]) === value);
}

function finalizedReceipt(receipt, tx, escrow, finalized) {
  if (!receipt || !same(receipt.transactionHash, tx) || (escrow !== null && !same(receipt.to, escrow)) ||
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
    escrow ? rpc('eth_getCode', [escrow, block]) : null,
    rpc('eth_call', [{ to: gasPriceOracle, data: operatorFeeSelector + gasUsed.toString(16).padStart(64, '0') }, block]),
  ]);
  if (!same(canonical?.hash, receipt.blockHash) || !same(canonical?.number, receipt.blockNumber)) {
    throw Error('Pilot receipt is not on the canonical Base chain');
  }
  if (escrow && (typeof code !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(code) ||
      !same('0x' + createHash('sha256').update(Buffer.from(code.slice(2), 'hex')).digest('hex'), runtimeHash))) {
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

function checkedNetwork(network) {
  if (!Object.hasOwn(networks, network)) throw Error('Expected mainnet or sepolia');
  return networks[network];
}

function finalizedHeight(config, chain, finalized) {
  if (chain !== config.chainId || !hash(finalized?.hash)) throw Error('Finalized ' + config.chainName + ' block required');
  return quantity(finalized.number, 'finalized block number');
}

async function recoverReportSigner(typedData) {
  let recoverTypedDataAddress;
  try { ({ recoverTypedDataAddress } = await import('viem')); }
  catch { throw Error('Measurement verification requires the pinned viem dependency from npm ci'); }
  try { return await recoverTypedDataAddress(typedData); }
  catch { throw Error('Invalid measurement EIP-712 report signature'); }
}

function selectMeasurementProfile(network, profile, expectedTerms, outcome) {
  if (profile === undefined && expectedTerms === undefined && outcome === 'pass') {
    return { expectedStake: legacyStake, absoluteFeeFloor: 0n };
  }
  const mainnet = profile === measurementProfile && network === 'mainnet' && outcome === 'pass';
  const sepolia = profile === sepoliaMeasurementProfile && network === 'sepolia' && ['pass', 'refund'].includes(outcome);
  if (!mainnet && !sepolia) throw Error('Expected the Base mainnet measurement-v1 or Base Sepolia measurement-sepolia-v1 profile and permitted outcome');
  if (!hash(expectedTerms) || BigInt(expectedTerms) === 0n) throw Error('Measurement profile requires reviewed terms bytes32');
  return { expectedStake: measurementStake, absoluteFeeFloor: measurementFloor, mainnet, sepolia };
}

// Validates receipt parsing without mistaking an unrelated transaction for a pilot job.
export async function readFinalizedBaseGas({ tx, network = 'mainnet', deployedContract, runtimeHash }, rpc) {
  if (!hash(tx)) throw Error('Expected one public transaction hash');
  const creationProof = deployedContract !== undefined || runtimeHash !== undefined;
  if (creationProof && (!isAddress(deployedContract) || !hash(runtimeHash))) {
    throw Error('Deployment gas must be pinned to an escrow address and reviewed runtime');
  }
  const config = checkedNetwork(network);
  const [chain, finalized, receipt] = await Promise.all([
    rpc('eth_chainId', []),
    rpc('eth_getBlockByNumber', ['finalized', false]),
    rpc('eth_getTransactionReceipt', [tx]),
  ]);
  finalizedReceipt(receipt, tx, null, finalizedHeight(config, chain, finalized));
  if (creationProof && (receipt.to !== null || !same(receipt.contractAddress, deployedContract))) {
    throw Error('Receipt is not the creation transaction of the pinned escrow');
  }
  return {
    evidence: 'receipt_fee_only',
    network: config.network, environment: config.environment,
    gas: await readFee(rpc, receipt, creationProof ? runtimeHash : null, creationProof ? deployedContract : null),
    ...(creationProof ? { deployedContract } : {}),
  };
}

export async function verifyPilotGas({
  escrow, runtimeHash, jobId, fundingTx, settlementTx, network = 'mainnet', profile, expectedTerms, outcome = 'pass',
}, rpc) {
  const config = checkedNetwork(network);
  const { usdc } = config;
  const { expectedStake, absoluteFeeFloor, mainnet, sepolia } = selectMeasurementProfile(network, profile, expectedTerms, outcome);
  const authorizedMeasurement = mainnet || sepolia;
  const refund = outcome === 'refund';
  if (!isAddress(escrow) || ![runtimeHash, jobId, fundingTx, settlementTx].every(hash) || same(fundingTx, settlementTx)) {
    throw Error('Expected escrow, reviewed runtime SHA-256, job ID and two distinct transaction hashes');
  }
  const [chain, finalized, funding, settlement] = await Promise.all([
    rpc('eth_chainId', []),
    rpc('eth_getBlockByNumber', ['finalized', false]),
    rpc('eth_getTransactionReceipt', [fundingTx]),
    rpc('eth_getTransactionReceipt', [settlementTx]),
  ]);
  const finalizedNumber = finalizedHeight(config, chain, finalized);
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
  if (authorizedMeasurement && !same(terms, expectedTerms)) throw Error('Measurement funding does not match reviewed terms');
  oneLog(funding, usdc, [event.authorizationUsed, addressTopic(buyer), jobId], 'pilot USDC authorization',
    (data) => data === '0x');
  verifyTransfer(funding, usdc, buyer, escrow, expectedStake, 'pilot deposit');

  const closed = oneLog(settlement, escrow, [event.closed, jobId], 'pilot Closed');
  const [passed, settledStake, charge, executionHash, signatureOffset, signatureLength] = words(closed.data, 9, 'pilot Closed data');
  const percentageFee = expectedStake * feeBps / 10_000n;
  const quotedFee = percentageFee < absoluteFeeFloor ? absoluteFeeFloor : percentageFee;
  const expectedFee = refund ? 0n : quotedFee;
  const sellerPayout = refund ? 0n : expectedStake - expectedFee;
  const signature = '0x' + closed.data.slice(386, 516).toLowerCase();
  if (BigInt(passed) !== (refund ? 0n : 1n) || BigInt(settledStake) !== expectedStake || BigInt(charge) !== expectedFee ||
      BigInt(executionHash) === 0n || BigInt(signatureOffset) !== 160n || BigInt(signatureLength) !== 65n ||
      !/^0x[0-9a-f]{128}(?:1b|1c)$/.test(signature) || !/^0+$/.test(closed.data.slice(516))) {
    throw Error(refund ? 'Missing or invalid signed FAIL refund' : 'Missing or invalid signed PASS settlement');
  }
  const [fundingGas, settlementGas, treasuryCall] = await Promise.all([
    readFee(rpc, funding, runtimeHash, escrow),
    readFee(rpc, settlement, runtimeHash, escrow),
    rpc('eth_call', [{ to: escrow, data: treasurySelector }, { blockHash: settlement.blockHash, requireCanonical: true }]),
  ]);
  const treasury = asAddress(treasuryCall, 'treasury');
  if (refund) {
    verifyTransfer(settlement, usdc, escrow, buyer, expectedStake, 'pilot buyer refund');
    if (settlement.logs.some(log => log.removed !== true && same(log.address, usdc) && same(log.topics?.[0], event.transfer) &&
        same(log.topics?.[1], addressTopic(escrow)) && !same(log.topics?.[2], addressTopic(buyer)))) {
      throw Error('Pilot refund cannot pay out to a party other than the original buyer');
    }
  } else {
    verifyTransfer(settlement, usdc, escrow, treasury, expectedFee, 'pilot treasury fee');
    verifyTransfer(settlement, usdc, escrow, seller, sellerPayout, 'pilot seller payout');
  }

  let measurement = {};
  if (authorizedMeasurement) {
    if (BigInt('0x' + signature.slice(66, 130)) > secp256k1HalfOrder) throw Error('Measurement report signature must use low s');
    const block = { blockHash: settlement.blockHash, requireCanonical: true };
    const [verifierWord, feeWord, canonical] = await Promise.all([
      rpc('eth_call', [{ to: escrow, data: verifierSelector }, block]),
      rpc('eth_call', [{ to: escrow, data: feeSelector + expectedStake.toString(16).padStart(64, '0') }, block]),
      rpc('eth_getBlockByNumber', [settlement.blockNumber, false]),
    ]);
    const verifier = asAddress(verifierWord, 'measurement escrow verifier');
    if (BigInt(words(feeWord, 1, 'measurement escrow fee')[0]) !== quotedFee) throw Error('Measurement escrow fee does not match the profile');
    if (!same(canonical?.hash, settlement.blockHash) || !same(canonical?.number, settlement.blockNumber)) {
      throw Error('Measurement settlement timestamp requires the canonical receipt block');
    }
    const settledTimestamp = quantity(canonical.timestamp, 'measurement settlement block timestamp');
    if (settledTimestamp === 0n || settledTimestamp > BigInt(deadline) || settledTimestamp > 8_640_000_000_000n) {
      throw Error('Measurement settlement block timestamp is outside the funded terms');
    }
    const settledAt = new Date(Number(settledTimestamp) * 1000).toISOString();
    const signer = await recoverReportSigner({
      domain: { name: 'RISE Job Escrow', version: '1', chainId: Number(config.chainId), verifyingContract: escrow },
      types: reportTypes,
      primaryType: 'Report',
      message: { job: jobId, buyer, seller, stake: expectedStake, terms, passed: !refund, executionHash },
      signature,
    });
    if (!isAddress(signer) || !same(signer, verifier)) throw Error('Measurement report signer does not match the escrow verifier');
    measurement = { profile, verifier, terms, settledAt };
    if (sepolia) {
      const balanceWord = await rpc('eth_call', [{ to: usdc, data: balanceOfSelector + addressTopic(escrow).slice(2) }, block]);
      const balance = BigInt(words(balanceWord, 1, 'test USDC escrow balance')[0]);
      if (balance !== 0n) throw Error('Expected zero test USDC in the closed escrow');
      measurement = { ...measurement, outcome, escrowBalanceAtomic: '0' };
    }
  }

  return {
    network: config.network, environment: config.environment, escrow, jobId, buyer, seller, treasury, ...measurement,
    payment: { asset: usdc, amountAtomic: expectedStake.toString(), treasuryFeeAtomic: expectedFee.toString(),
      sellerPayoutAtomic: sellerPayout.toString(), executionHash, verifierSignature: signature,
      ...(sepolia ? { refundAtomic: refund ? expectedStake.toString() : '0' } : {}) },
    gas: { currency: 'ETH', funding: fundingGas, settlement: settlementGas,
      totalGasWei: (BigInt(fundingGas.totalGasWei) + BigInt(settlementGas.totalGasWei)).toString(),
      equivalentUsdcAtomic: null },
  };
}

function jsonRpc(url) {
  if (!url) throw Error('Set BASE_RPC_URL to an archive RPC for the selected Base network');
  return async (method, params) => {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error('Base RPC unavailable');
    const body = await response.json();
    if (body?.error || !body || !Object.hasOwn(body, 'result')) throw Error('Base RPC failed: ' + method);
    return body.result;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = process.argv.slice(2);
  const network = input[0] === '--sepolia' ? 'sepolia' : 'mainnet';
  if (network === 'sepolia') input.shift();
  try {
    const rpc = jsonRpc(process.env.BASE_RPC_URL?.trim() || checkedNetwork(network).rpcUrl);
    let profile, expectedTerms, outcome;
    if (input[0] === '--profile' && input[2] === '--terms') {
      [, profile, , expectedTerms] = input.splice(0, 4);
    }
    if (input[0] === '--outcome') [, outcome] = input.splice(0, 2);
    let report;
    if (profile === undefined && input[0] === '--receipt-only' && input.length === 2) {
      report = await readFinalizedBaseGas({ tx: input[1], network }, rpc);
    } else if (input.length === 5) {
      const [escrow, runtimeHash, jobId, fundingTx, settlementTx] = input;
      report = await verifyPilotGas({ escrow, runtimeHash, jobId, fundingTx, settlementTx, network, profile, expectedTerms, outcome }, rpc);
    } else {
      throw Error('Usage: pilot-gas.mjs [--sepolia] [--profile <profile> --terms <bytes32> [--outcome pass|refund]] <escrow> <runtime-sha256> <job> <funding-tx> <settlement-tx>, or [--sepolia] --receipt-only <tx>');
    }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('Gas evidence unavailable: ' + error.message);
    process.exitCode = 1;
  }
}
