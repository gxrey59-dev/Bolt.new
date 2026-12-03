import assert from 'node:assert/strict';
import test from 'node:test';
import { keccak256 } from 'viem';
import { BASE_DEX } from '../wallet-policy/gas-flywheel/base-dex.mjs';
import { checkQuotePrice, flywheelTick, newBook, selectSwapAtomic } from '../wallet-policy/gas-flywheel/engine.mjs';
import { BASE_USDC, CHAIN_ID, locked } from '../wallet-policy/gas-flywheel/gate.mjs';
import { creditFinalizedFee } from '../wallet-policy/gas-flywheel/treasury.mjs';

// MOCK integration fixtures only. None uses a private key, real RPC, or transferable signature.
const now = 1_000_000;
const hash = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const addr = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const permitSignature = `0x${'91'.repeat(64)}1b`;
const revokeSignature = `0x${'93'.repeat(64)}1c`;
const signedBytes = '0xf00d';
const swapHash = keccak256(signedBytes);
const policy = {
  chainId: CHAIN_ID, treasury: addr(1), escrow: addr(2), controller: addr(3), evidenceSigner: addr(4), runtimeSha256: hash(1),
  maxSwapAtomic: '1000000', maxSwapGasWei: '1000000000000', maxBalanceWei: '2000000000000000',
  refillBelowWei: '500000000000000', maxSlippageBps: 50, maxPriceDeviationBps: 150, validFrom: now - 30, validUntil: now + 120,
};
const gate = {
  policy, policyDigest: hash(2), now, reserve: addr(5),
  bootstrap: { chainId: CHAIN_ID, txHash: hash(3), amountWei: '2000000000000000', ledgerKind: 'seed_loan_not_revenue' },
};
const price = {
  chainId: CHAIN_ID, asset: BASE_USDC, ethUsdcPriceAtomic: '2000000000', observedAt: now - 30,
  expiresAt: now + 150, source: 'MOCK:engine-fixture',
};
const fee = (n, overrides = {}) => ({
  chainId: CHAIN_ID, asset: BASE_USDC, environment: 'MAINNET', classification: 'external_verified_job',
  kind: 'treasury_fee', finality: 'finalized', verified: true,
  jobId: hash(n + 100), settlementTx: hash(n + 200), treasuryFeeAtomic: '20000', settledAt: now,
  actualGasWei: '10000000000000', ...overrides,
});
const seed = (count = 50) => {
  let book = newBook();
  for (let n = 0; n < count; n++) book = { ...book, treasury: creditFinalizedFee(book.treasury, fee(n), price) };
  return book;
};
const fundedNative = 300_000_000_000_000n;

function fixture({ book = seed(), ...overrides } = {}) {
  const control = {
    gateReads: 0, nativeReads: 0, usdcReads: 0, proofReads: 0, gate, native: fundedNative, usdc: 10_000_000n, receipt: null,
    ack: swapHash, inputSwapPrice: { signature: 'MOCK:no-credential' }, feeAttestations: [], ...overrides,
  };
  const trace = [];
  let journal = structuredClone(book);
  const client = {
    readContract: async ({ address, functionName, args }) => {
      trace.push('usdc');
      assert.equal(address, BASE_USDC);
      assert.equal(functionName, 'balanceOf');
      assert.deepEqual(args, [policy.treasury]);
      const read = ++control.usdcReads;
      return control.onUsdcRead ? control.onUsdcRead(read) : control.usdc;
    },
    getBalance: async ({ address }) => {
      trace.push('native');
      assert.equal(address, policy.treasury);
      const read = ++control.nativeReads;
      return control.onNativeRead ? control.onNativeRead(read) : control.native;
    },
    getBlock: async ({ blockTag }) => {
      trace.push('block');
      assert.equal(blockTag, 'latest');
      return { timestamp: BigInt(now), number: 201n, hash: hash(8) };
    },
    request: async ({ method, params }, opts) => {
      trace.push('broadcast');
      assert.equal(method, 'eth_sendRawTransaction');
      assert.deepEqual(params, [signedBytes]);
      assert.deepEqual(opts, { retryCount: 0 });
      assert.equal(journal.inFlight.txHash, swapHash, 'hash is persisted before broadcast');
      assert.equal(journal.treasury.pendingSwap.intentId, swapHash, 'reserve is locked before broadcast');
      if (control.broadcastError) throw control.broadcastError;
      return control.ack;
    },
  };
  const fetchGate = async () => {
    trace.push('gate');
    const read = ++control.gateReads;
    return control.onGate ? control.onGate(read, trace) : control.gate;
  };
  const persist = async (next) => {
    trace.push('persist');
    if (control.persistError) throw control.persistError;
    journal = JSON.parse(JSON.stringify(next));
  };
  const getSigner = async () => {
    trace.push('signer');
    return {
      address: control.wrongSigner ? addr(8) : policy.treasury,
      signTypedData: async ({ operation }) => {
        trace.push(`permit:${operation}`);
        return operation === 'spend' ? permitSignature : revokeSignature;
      },
      signTransaction: async (request) => {
        trace.push('sign-transaction');
        assert.equal(request.type, 'eip1559');
        assert.equal(request.chainId, CHAIN_ID);
        assert.equal(request.to, BASE_DEX.router);
        assert.equal(request.value, 0n);
        assert.equal(Object.hasOwn(request, 'from'), false);
        return signedBytes;
      },
    };
  };
  const makeDex = ({ treasury, relayer, rpc }) => {
    trace.push('create-dex');
    assert.equal(treasury, policy.treasury);
    assert.equal(relayer, treasury);
    assert.equal(typeof rpc, 'function');
    return {
      quote: async ({ amountAtomic, slippageBps, maxSwapGasWei }) => {
        trace.push('quote');
        assert.equal(amountAtomic, 1_000_000n);
        assert.equal(slippageBps, 50n);
        assert.equal(maxSwapGasWei, BigInt(policy.maxSwapGasWei));
        const deadline = BigInt(now + 100);
        const permit = (operation, value, nonce) => ({
          operation, primaryType: 'Permit', domain: { chainId: CHAIN_ID, verifyingContract: BASE_USDC },
          message: { owner: treasury, spender: BASE_DEX.router, value, deadline, nonce },
        });
        return {
          amountAtomic, owner: treasury, deadline, permit: permit('spend', amountAtomic, 9n), revokePermit: permit('revoke', 0n, 10n),
          quotedNativeOutWei: 500_000_000_000_000n, minimumNativeOutWei: 497_500_000_000_000n,
          ...control.quoteOverride,
        };
      },
      prepare: async ({ permitSignature: signedPermit, revokeSignature: signedRevoke, quote }) => {
        trace.push('prepare');
        assert.equal(signedPermit, permitSignature);
        assert.equal(signedRevoke, revokeSignature);
        const transaction = {
          type: 'eip1559', chainId: CHAIN_ID, from: treasury, to: BASE_DEX.router, value: 0n,
          data: '0x12345678', gas: 100_000n, nonce: 2, maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 100_000n,
        };
        return {
          transaction: { ...transaction, ...control.transactionOverride },
          evidence: {
            chainId: CHAIN_ID, owner: treasury, router: BASE_DEX.router, pool: addr(6), fee: 100,
            inputDigest: keccak256(transaction.data), routerCodeHash: hash(36), amountAtomic: String(quote.amountAtomic),
            minimumNativeOutWei: String(quote.minimumNativeOutWei), simulatedNativeOutWei: String(quote.quotedNativeOutWei),
            gasLimit: String(transaction.gas), nonce: String(transaction.nonce),
            maxFeePerGas: String(transaction.maxFeePerGas), maxPriorityFeePerGas: String(transaction.maxPriorityFeePerGas),
            maxEstimatedGasWei: '500000000000', maxSwapGasWei: policy.maxSwapGasWei, feeRatioBps: '100',
            quoteBlockHash: hash(8), preparedBlockHash: hash(8), preparedAt: String(now), deadline: String(now + 100),
            ...control.evidenceOverride,
          },
        };
      },
      verifyReceipt: async ({ txHash, prepared }) => {
        trace.push('verify-receipt');
        assert.equal(txHash, swapHash);
        assert.equal(prepared.inputDigest, keccak256('0x12345678'));
        return control.receipt ?? { canonicalFinalized: false, state: 'included' };
      },
    };
  };
  const verifyFee = async ({ gate: actualGate, raw }) => {
    trace.push('verify-fee');
    assert.deepEqual(actualGate, gate);
    assert.equal(raw.classification, 'external_verified_job');
    return { evidence: raw, quote: price };
  };
  const verifyPrice = async (actualGate, raw, timestamp) => {
    trace.push('verify-price');
    control.proofReads++;
    assert.deepEqual(actualGate, gate);
    assert.equal(raw?.signature, 'MOCK:no-credential');
    if (timestamp !== undefined) assert.equal(timestamp, control.receipt?.settledAt);
    return control.priceOverride ?? price;
  };
  return {
    control, trace, journal: () => structuredClone(journal),
    tick: () => flywheelTick({ client, fetchGate, book: structuredClone(journal), persist, getSigner, verifyFee, verifyPrice, makeDex,
      feeAttestations: control.feeAttestations, inputSwapPrice: control.inputSwapPrice }),
  };
}

test('MOCK exact 1 USDC threshold and authorized balance bands', () => {
  assert.equal(selectSwapAtomic('999999', fundedNative, policy), 0n);
  assert.equal(selectSwapAtomic('1000000', fundedNative, policy), 1_000_000n);
  assert.equal(selectSwapAtomic('9000000', fundedNative, policy), 1_000_000n);
  assert.equal(selectSwapAtomic('1000000', BigInt(policy.refillBelowWei), policy), 0n);
  assert.throws(() => selectSwapAtomic('1000000', BigInt(policy.maxSwapGasWei), policy), /too low to safely prepay/);
  const quote = { amountAtomic: 1_000_000n, quotedNativeOutWei: 500_000_000_000_000n, minimumNativeOutWei: 497_500_000_000_000n };
  assert.doesNotThrow(() => checkQuotePrice(quote, price, fundedNative, policy));
  assert.throws(() => checkQuotePrice({ ...quote, minimumNativeOutWei: 450_000_000_000_000n }, price, fundedNative, policy), /diverges/);
  assert.throws(() => checkQuotePrice(quote, price, 1_550_000_000_000_000n, policy), /balance cap/);
});

test('MOCK closed gate stops before any DEX, proof, balance, signer, persistence, or broadcast calls', async () => {
  const f = fixture({ onGate: () => locked('Live mainnet admission is closed') });
  await assert.rejects(f.tick(), { code: 'FLYWHEEL_LOCKED', message: /admission is closed/ });
  assert.deepEqual(f.trace, ['gate']);
});

test('MOCK verified threshold-crossing fee is persisted once; missing signed price prevents swapping', async () => {
  const f = fixture({ book: seed(49), inputSwapPrice: undefined, feeAttestations: [fee(49)] });
  const pending = await f.tick();
  assert.equal(pending.result, 'awaiting_signed_swap_price');
  assert.equal(pending.gasReserveAtomic, '1000000');
  assert.equal(f.trace.filter(x => x === 'verify-fee').length, 1);
  assert.equal(f.trace.filter(x => x === 'persist').length, 1);
  assert.equal(await f.tick().then(r => r.gasReserveAtomic), '1000000');
  assert.equal(f.trace.filter(x => x === 'verify-fee').length, 1);
  assert.ok(!f.trace.includes('quote') && !f.trace.includes('signer') && !f.trace.includes('broadcast'));
  const backed = fixture({ usdc: 999_999n });
  await assert.rejects(backed.tick(), /cannot back both/);
  assert.ok(!backed.trace.includes('signer'));
});

test('MOCK approval rechecked before permits, before signing the transaction and again before broadcast', async () => {
  const gateChange = { ...gate, policyDigest: hash(91) };
  const beforePermit = fixture({ onGate: (_, events) => events.includes('quote') ? gateChange : gate });
  await assert.rejects(beforePermit.tick(), /approval changed/);
  assert.ok(!beforePermit.trace.includes('signer'));
  const beforeTx = fixture({ onGate: (_, events) => events.includes('prepare') ? gateChange : gate });
  await assert.rejects(beforeTx.tick(), /preflight/);
  assert.ok(beforeTx.trace.includes('permit:revoke'));
  assert.ok(!beforeTx.trace.includes('sign-transaction') && !beforeTx.trace.includes('broadcast'));
  const beforeBroadcast = fixture({ onGate: (_, events) => events.includes('persist') ? gateChange : gate });
  await assert.rejects(beforeBroadcast.tick(), /no transaction transmitted/);
  assert.ok(beforeBroadcast.trace.includes('sign-transaction'));
  assert.ok(!beforeBroadcast.trace.includes('broadcast'));
});

test('MOCK blocks eip1559 type, exact router and calldata digest mismatches before transaction signing', async () => {
  for (const bad of [
    { transactionOverride: { type: 'legacy' } }, { transactionOverride: { to: addr(49) } },
    { transactionOverride: { data: '0x12340000' } }, { evidenceOverride: { inputDigest: hash(101) } },
    { transactionOverride: { gas: 2_000_000n } }, { transactionOverride: { maxPriorityFeePerGas: 10_000_000n } },
    { evidenceOverride: { simulatedNativeOutWei: '1' } },
  ]) {
    const f = fixture(bad);
    await assert.rejects(f.tick(), { code: 'FLYWHEEL_LOCKED' });
    assert.ok(!f.trace.includes('sign-transaction') && !f.trace.includes('persist') && !f.trace.includes('broadcast'));
  }
});

test('MOCK refuses unscoped permits and a quote deadline outside either signed window', async () => {
  const expiresWithPolicy = fixture({ quoteOverride: { deadline: BigInt(policy.validUntil) } });
  await assert.rejects(expiresWithPolicy.tick(), /deadline.*expiry/);
  assert.ok(!expiresWithPolicy.trace.includes('signer'));
  const expiresWithPrice = fixture({ priceOverride: { ...price, expiresAt: now + 100 } });
  await assert.rejects(expiresWithPrice.tick(), /deadline.*expiry/);
  const wrongPermit = fixture({ quoteOverride: { permit: { operation: 'spend' } } });
  await assert.rejects(wrongPermit.tick(), /exact USDC approval/);
  assert.ok(!wrongPermit.trace.includes('permit:spend') && !wrongPermit.trace.includes('sign-transaction'));
});

test('MOCK detects a native balance drained during preparation at the last balance read', async () => {
  const f = fixture({ onNativeRead: (n) => n === 1 ? fundedNative : 0n });
  await assert.rejects(f.tick(), /balance|gas|preflight/i);
  assert.ok(f.trace.includes('prepare'));
  assert.ok(f.trace.lastIndexOf('native') > f.trace.indexOf('prepare'));
  assert.ok(!f.trace.includes('sign-transaction') && !f.trace.includes('broadcast'));
  const unbacked = fixture({ onUsdcRead: (n) => n === 1 ? 10_000_000n : 0n });
  await assert.rejects(unbacked.tick(), /balances changed/);
  assert.ok(unbacked.trace.lastIndexOf('usdc') > unbacked.trace.indexOf('prepare'));
  assert.ok(!unbacked.trace.includes('sign-transaction'));
});

test('MOCK journal write failure never broadcasts a signed request', async () => {
  const f = fixture({ persistError: new Error('MOCK: disk unavailable') });
  await assert.rejects(f.tick(), /disk unavailable/);
  assert.ok(f.trace.includes('sign-transaction'));
  assert.ok(!f.trace.includes('broadcast'));
  assert.equal(f.journal().inFlight, null);
});

test('MOCK lost or mismatched ack never rebroadcasts; verified canonical finality debits once', async () => {
  for (const failure of [{ broadcastError: new Error('MOCK lost acknowledgement') }, { ack: hash(83) }]) {
    const f = fixture(failure);
    await assert.rejects(f.tick(), /acknowledgement|hash not confirmed/);
    assert.equal(f.journal().inFlight.txHash, swapHash);
    assert.equal(f.journal().treasury.gasReserveAtomic, '1000000');
    assert.equal((await f.tick()).result, 'awaiting_swap_finality');
    assert.equal(f.trace.filter(x => x === 'broadcast').length, 1);

    f.control.receipt = {
      canonicalFinalized: true, state: 'finalized', settledAt: now + 10, inputUsdcAtomic: '1000000',
      receivedNativeWei: '500000000000000', withinSwapGasPolicy: true, gas: { totalGasWei: '500000000000' },
    };
    const done = await f.tick();
    assert.equal(done.result, 'swap_finalized');
    assert.equal(done.inFlightTx, null);
    assert.equal(done.gasReserveAtomic, '0');
    assert.equal(done.outstandingGasShortfallAtomic, '1000');
    assert.equal(f.journal().verifiedSwapReceipts.length, 1);
    assert.equal(f.journal().treasury.swaps[0].txHash, swapHash);
    assert.equal((await f.tick()).result, 'accumulating_gas_reserve');
    assert.equal(f.trace.filter(x => x === 'broadcast').length, 1);
    assert.equal(f.journal().verifiedSwapReceipts.length, 1);
  }
});

test('MOCK finalized receipt exceeding the persisted native cap is booked then freezes subsequent execution', async () => {
  const f = fixture();
  assert.equal((await f.tick()).result, 'submitted_swap_pending_finality');
  assert.equal(f.journal().inFlight.nativeBeforeWei, String(fundedNative));
  f.control.receipt = {
    canonicalFinalized: true, state: 'finalized', settledAt: now + 10, inputUsdcAtomic: '1000000',
    receivedNativeWei: '1800000000000000', withinSwapGasPolicy: true, gas: { totalGasWei: '500000000000' },
  };
  const done = await f.tick();
  assert.equal(done.result, 'swap_finalized');
  assert.equal(done.gasReserveAtomic, '0');
  assert.match(done.stopped, /envelope exceeded/);
  assert.equal((await f.tick()).result, 'closed_by_risk_guard');
  assert.equal(f.trace.filter(x => x === 'broadcast').length, 1);
});

test('MOCK finalized revert keeps reserve intact, records native gas, and stops further execution', async () => {
  const f = fixture();
  assert.equal((await f.tick()).result, 'submitted_swap_pending_finality');
  f.control.receipt = { canonicalFinalized: true, state: 'reverted', settledAt: now + 10, gas: { totalGasWei: '100000000000' } };
  const done = await f.tick();
  assert.equal(done.result, 'swap_reverted');
  assert.equal(done.gasReserveAtomic, '1000000');
  assert.equal(done.inFlightTx, null);
  assert.match(done.stopped, /swap reverted/);
  assert.equal(f.journal().treasury.swaps[0].actualGasWei, '100000000000');
  assert.equal((await f.tick()).result, 'closed_by_risk_guard');
  assert.equal(f.trace.filter(x => x === 'broadcast').length, 1);
});
