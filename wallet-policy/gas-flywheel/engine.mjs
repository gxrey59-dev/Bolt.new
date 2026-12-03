import { keccak256, parseAbi } from 'viem';
import { BASE_DEX, createBaseDex } from './base-dex.mjs';
import { BASE_USDC, CHAIN_ID, eqHex, hash, locked, MIN_RESERVE_ATOMIC, quantity } from './gate.mjs';
import { verifiedFeeFromChain, verifiedSwapPrice } from './evidence.mjs';
import {
  availableGasReserveAtomic, createTreasury, creditFinalizedFee, lockSwapReserve, priceFinalizedSwapGas, reconcileFinalizedSwap,
} from './treasury.mjs';

const USDC_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);
const WEI = 10n ** 18n, BPS = 10_000n;
const min = (a, b) => a < b ? a : b;
const ceil = (value, denominator) => (value + denominator - 1n) / denominator;

export function newBook() {
  return { version: 1, binding: null, bootstrapLoan: null, treasury: createTreasury(), inFlight: null, stopped: null,
    verifiedSwapReceipts: [] };
}

export function selectSwapAtomic(reserveAtomic, relayerWei, policy) {
  const available = quantity(reserveAtomic);
  if (available < MIN_RESERVE_ATOMIC) return 0n;
  if (relayerWei >= BigInt(policy.refillBelowWei)) return 0n;
  if (relayerWei <= BigInt(policy.maxSwapGasWei)) locked('Native ETH too low to safely prepay a reserve swap; stop without a human refill');
  const batch = min(available, BigInt(policy.maxSwapAtomic));
  return batch;
}

export function checkQuotePrice(quote, priceProof, balanceWei, policy) {
  const { amountAtomic, quotedNativeOutWei, minimumNativeOutWei } = quote;
  const reference = amountAtomic * WEI;
  const price = quantity(priceProof.ethUsdcPriceAtomic);
  const deviation = BigInt(policy.maxPriceDeviationBps);
  if (minimumNativeOutWei * price * BPS < reference * (BPS - deviation) ||
      quotedNativeOutWei * price * BPS > reference * (BPS + deviation)) locked('DEX quote diverges from the signed ETH/USDC reference');
  // The preflight envelope leaves signed-price headroom. An exact-input router has no maximum-
  // output field, so independently freeze further execution on any detected wallet cap overrun.
  const upper = ceil(quotedNativeOutWei * (BPS + deviation), BPS);
  if (balanceWei + upper > BigInt(policy.maxBalanceWei)) locked('Quoted native ETH risks exceeding the authorized relayer balance cap');
}

function boundBook(book, gate) {
  if (book.version !== 1 || !Array.isArray(book.verifiedSwapReceipts) || !book.treasury ||
      Boolean(book.inFlight) !== Boolean(book.treasury.pendingSwap)) locked('Treasury journal or swap lock is inconsistent');
  availableGasReserveAtomic(book.treasury);
  if (book.inFlight &&
      (!eqHex(book.inFlight.intentId, book.treasury.pendingSwap.intentId) ||
      book.inFlight.prepared?.amountAtomic !== book.treasury.pendingSwap.amountAtomic)) locked('In-flight transaction differs from its treasury lock');
  const binding = { chainId: CHAIN_ID, treasury: gate.policy.treasury, escrow: gate.policy.escrow, runtimeSha256: gate.policy.runtimeSha256 };
  if (book.binding && JSON.stringify(book.binding) !== JSON.stringify(binding)) locked('Treasury journal is for a different escrow or beneficiary');
  if (book.bootstrapLoan &&
      (!eqHex(book.bootstrapLoan.txHash, gate.bootstrap.txHash) || book.bootstrapLoan.amountWei !== gate.bootstrap.amountWei)) {
    locked('A different bootstrap cannot be added to a previously seeded journal');
  }
  return { ...book, binding, bootstrapLoan: book.bootstrapLoan ?? gate.bootstrap };
}

function covers(price, time) {
  return price && Number.isSafeInteger(time) && time >= price.observedAt && time < price.expiresAt;
}

export async function flywheelTick({
  client, fetchGate, book, persist, feeAttestations = [], inputSwapPrice, getSigner,
  verifyFee = verifiedFeeFromChain, verifyPrice = verifiedSwapPrice, makeDex = createBaseDex,
}) {
  // The actual entry point always supplies the live manifest and the signed controller gate.
  const gate = await fetchGate();
  let next = boundBook(book, gate);
  const report = reason => ({
    result: reason, gasReserveAtomic: next.treasury.gasReserveAtomic,
    distributableAtomic: next.treasury.distributableAtomic,
    outstandingGasShortfallAtomic: next.treasury.outstandingGasShortfallAtomic,
    unpricedSwapGasWei: next.treasury.unpricedSwapGasWei,
    externalFeesCollectedAtomic: next.treasury.externalFeesCollectedAtomic,
    inFlightTx: next.inFlight?.txHash ?? null, stopped: next.stopped,
    bootstrapLoan: next.bootstrapLoan,
  });
  const call = (method, params) => client.request({ method, params }, { retryCount: 0 });
  const dex = makeDex({ rpc: call, treasury: gate.policy.treasury, relayer: gate.policy.treasury });

  if (next.inFlight) {
    const pending = next.inFlight;
    if (!eqHex(pending.policyDigest, gate.policyDigest)) locked('Existing swap must be reconciled against its original authorization');
    const receipt = await dex.verifyReceipt({ txHash: pending.txHash, prepared: pending.prepared });
    if (!receipt.canonicalFinalized) return report('awaiting_swap_finality');
    const success = receipt.state === 'finalized';
    if ((!success && receipt.state !== 'reverted') || !Number.isSafeInteger(receipt.settledAt)) locked('Ambiguous finalized swap evidence');
    const matched = success ? receipt.inputUsdcAtomic : '0';
    const gas = receipt.gas.totalGasWei;
    const valuation = covers(pending.priceProof, receipt.settledAt) ? pending.priceProof : undefined;
    const updated = reconcileFinalizedSwap(next.treasury, {
      chainId: CHAIN_ID, asset: BASE_USDC, finality: 'finalized', verified: true,
      intentId: pending.intentId, txHash: pending.txHash, status: success ? 'success' : 'reverted',
      usdcSpentAtomic: matched, actualGasWei: gas, settledAt: receipt.settledAt,
    }, valuation);
    const balance = await client.getBalance({ address: gate.policy.treasury });
    const maxBalance = quantity(gate.policy.maxBalanceWei);
    const overrun = quantity(gas) > quantity(gate.policy.maxSwapGasWei) || balance > maxBalance ||
      (success && (receipt.withinSwapGasPolicy !== true ||
        quantity(pending.nativeBeforeWei) + quantity(receipt.receivedNativeWei) > maxBalance));
    next = { ...next, treasury: updated, inFlight: null, verifiedSwapReceipts: [...next.verifiedSwapReceipts, receipt],
      stopped: overrun ? 'authorized gas or balance envelope exceeded; operator review required' : !success ? 'swap reverted; operator review required' : next.stopped };
    await persist(next);
    // One action per tick: finalization never causes another broadcast.
    return report(success ? 'swap_finalized' : 'swap_reverted');
  }
  if (next.stopped) return report('closed_by_risk_guard');

  // Do not claim distributable funds against unpriced finalized swap gas. Only an approved
  // historical reference covering the original on-chain timestamp can price a missing cost.
  if (BigInt(next.treasury.unpricedSwapGasWei) > 0n) {
    const unpriced = next.treasury.swaps.find(s => s.gasCostUsdcAtomic === null);
    if (!inputSwapPrice || !unpriced) return report('awaiting_historical_gas_price');
    const valuation = await verifyPrice(gate, inputSwapPrice, unpriced.settledAt);
    next = { ...next, treasury: priceFinalizedSwapGas(next.treasury, unpriced.txHash, valuation) };
    await persist(next);
    return report('historical_swap_gas_priced');
  }

  for (const raw of feeAttestations) {
    const prior = next.treasury.fees.find(row => eqHex(row.jobId, raw?.jobId) && eqHex(row.settlementTx, raw?.settlementTx));
    if (prior) continue;
    const { evidence, quote } = await verifyFee({ gate, client, raw });
    next = { ...next, treasury: creditFinalizedFee(next.treasury, evidence, quote) };
    await persist(next);
  }

  const [usdc, native] = await Promise.all([
    client.readContract({ address: BASE_USDC, abi: USDC_ABI, functionName: 'balanceOf', args: [gate.policy.treasury] }),
    client.getBalance({ address: gate.policy.treasury }),
  ]);
  if (usdc < BigInt(next.treasury.gasReserveAtomic) + BigInt(next.treasury.distributableAtomic)) {
    locked('Treasury USDC cannot back both dedicated accounting buckets');
  }
  if (native > BigInt(gate.policy.maxBalanceWei)) locked('Relayer is already above its authorized ETH cap');
  const reserve = availableGasReserveAtomic(next.treasury);
  if (BigInt(reserve) < MIN_RESERVE_ATOMIC) {
    return report(native <= BigInt(gate.policy.maxSwapGasWei) ? 'gas_bootstrap_spent_reserve_below_threshold' : 'accumulating_gas_reserve');
  }
  const amount = selectSwapAtomic(reserve, native, gate.policy);
  if (!amount) return report('relayer_above_refill_floor');
  if (!inputSwapPrice) return report('awaiting_signed_swap_price');
  const valuation = await verifyPrice(gate, inputSwapPrice);
  const quote = await dex.quote({ amountAtomic: amount, slippageBps: BigInt(gate.policy.maxSlippageBps),
    maxSwapGasWei: BigInt(gate.policy.maxSwapGasWei) });
  if (quote.amountAtomic !== amount || !eqHex(quote.owner, gate.policy.treasury)) locked('DEX quote does not match the reserved amount and relayer');
  checkQuotePrice(quote, valuation, native, gate.policy);
  const deadline = quote.deadline;
  if (typeof deadline !== 'bigint' || deadline < BigInt(gate.now) ||
      deadline >= BigInt(gate.policy.validUntil) || deadline >= BigInt(valuation.expiresAt)) {
    locked('Swap deadline must precede approval and price expiry');
  }

  // Recheck live stop/approval before obtaining even a scoped permit.
  if (!eqHex((await fetchGate()).policyDigest, gate.policyDigest)) locked('Flywheel approval changed during quote');
  const signer = await getSigner();
  if (!eqHex(signer.address, gate.policy.treasury)) locked('Signer must be the approved treasury relayer');
  const validPermit = (permit, value) => permit?.primaryType === 'Permit' &&
    permit.domain?.chainId === CHAIN_ID && eqHex(permit.domain.verifyingContract, BASE_USDC) &&
    eqHex(permit.message?.owner, gate.policy.treasury) && eqHex(permit.message?.spender, BASE_DEX.router) &&
    permit.message?.value === value && permit.message?.deadline === deadline && typeof permit.message?.nonce === 'bigint';
  if (!validPermit(quote.permit, amount) || !validPermit(quote.revokePermit, 0n) ||
      quote.revokePermit.message.nonce !== quote.permit.message.nonce + 1n) locked('Swap permits are not the exact USDC approval and revocation');
  const permitSignature = await signer.signTypedData(quote.permit);
  const revokeSignature = await signer.signTypedData(quote.revokePermit);
  const prepared = await dex.prepare({ quote, permitSignature, revokeSignature });
  const preflight = await fetchGate();
  const [canonicalBlock, liveUsdc, liveNative] = await Promise.all([
    client.getBlock({ blockTag: 'latest' }),
    client.readContract({ address: BASE_USDC, abi: USDC_ABI, functionName: 'balanceOf', args: [gate.policy.treasury] }),
    client.getBalance({ address: gate.policy.treasury }),
  ]);
  if (liveUsdc < BigInt(next.treasury.gasReserveAtomic) + BigInt(next.treasury.distributableAtomic) ||
      liveNative <= BigInt(gate.policy.maxSwapGasWei) || liveNative >= BigInt(gate.policy.refillBelowWei)) {
    locked('Relayer balances changed outside the supported swap envelope');
  }
  const simulatedOutput = quantity(prepared.evidence.simulatedNativeOutWei);
  if (simulatedOutput < quote.minimumNativeOutWei) locked('Simulated swap output is below the funded minimum');
  const quotedNativeOutWei = simulatedOutput > quote.quotedNativeOutWei ? simulatedOutput : quote.quotedNativeOutWei;
  checkQuotePrice({ ...quote, quotedNativeOutWei }, valuation, liveNative, gate.policy);
  const tx = prepared.transaction;
  const l2WithinBound = typeof tx.gas === 'bigint' && tx.gas > 0n &&
    typeof tx.maxFeePerGas === 'bigint' && tx.maxFeePerGas > 0n &&
    typeof tx.maxPriorityFeePerGas === 'bigint' && tx.maxPriorityFeePerGas >= 0n && tx.maxPriorityFeePerGas <= tx.maxFeePerGas &&
    tx.gas * tx.maxFeePerGas <= quantity(gate.policy.maxSwapGasWei) &&
    tx.gas * tx.maxFeePerGas <= quantity(prepared.evidence.maxEstimatedGasWei);
  if (!eqHex(preflight.policyDigest, gate.policyDigest) || !covers(valuation, preflight.now) ||
      canonicalBlock.timestamp >= deadline || quantity(prepared.evidence.deadline) !== deadline || !l2WithinBound ||
      tx.chainId !== CHAIN_ID || tx.type !== 'eip1559' || tx.value !== 0n || !eqHex(tx.from, gate.policy.treasury) ||
      !eqHex(tx.to, BASE_DEX.router) || !eqHex(keccak256(tx.data), prepared.evidence.inputDigest) ||
      quantity(prepared.evidence.amountAtomic) !== amount ||
      quantity(prepared.evidence.maxEstimatedGasWei) > quantity(gate.policy.maxSwapGasWei)) {
    locked('Swap preflight lost a signed bound, deadline, amount, approval, or price');
  }
  const { type, chainId, from: fromOnly, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas, nonce } = tx;
  const request = { type, chainId, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas, nonce };
  if (!eqHex(fromOnly, signer.address)) locked('Transaction source is not the approved relayer');
  const serialized = await signer.signTransaction(request);
  const txHash = hash(keccak256(serialized));
  const intentId = txHash;

  // Write the reserve lock and expected hash before transmitting. A lost RPC acknowledgement
  // can block future swaps pending independent confirmation. It never causes an automatic resend.
  next = { ...next, treasury: lockSwapReserve(next.treasury, { chainId: CHAIN_ID, intentId, amountAtomic: amount.toString() }),
    inFlight: { intentId, txHash, policyDigest: gate.policyDigest,
      nativeBeforeWei: liveNative.toString(), prepared: prepared.evidence, priceProof: valuation } };
  await persist(next);
  const finalGate = await fetchGate();
  if (!eqHex(finalGate.policyDigest, gate.policyDigest) || !covers(valuation, finalGate.now) || BigInt(finalGate.now) >= deadline) {
    locked('Swap gate changed before submission; no transaction transmitted');
  }
  const accepted = await call('eth_sendRawTransaction', [serialized]);
  if (!eqHex(accepted, txHash)) locked('Broadcast hash not confirmed; persist the lock and reconcile the known hash');
  return report('submitted_swap_pending_finality');
}
