import { verifyMessage } from 'viem';
import { verifyPilotGas } from '../pilot-gas.mjs';
import { address, BASE_USDC, CHAIN_ID, eqHex, hash, locked, quantity, second } from './gate.mjs';

const sig = value => typeof value === 'string' && /^0x[0-9a-f]{130}$/i.test(value);
const MAX_PRICE_AGE_S = 15 * 60;

function normalizePrice(input) {
  if (input?.chainId !== CHAIN_ID || !eqHex(input.asset, BASE_USDC) ||
      typeof input.source !== 'string' || !/^[a-z0-9_./:-]{1,80}$/i.test(input.source)) locked('Unrecognized ETH/USDC price quote');
  const price = quantity(input.ethUsdcPriceAtomic);
  const observedAt = second(input.observedAt);
  const expiresAt = second(input.expiresAt);
  if (price === 0n || expiresAt <= observedAt || expiresAt - observedAt > MAX_PRICE_AGE_S) locked('Invalid quote window or price');
  return { chainId: CHAIN_ID, asset: BASE_USDC, ethUsdcPriceAtomic: price.toString(), observedAt, expiresAt, source: input.source };
}

function covers(price, timestamp) {
  if (timestamp < price.observedAt || timestamp >= price.expiresAt) locked('ETH/USDC quote does not cover the chain timestamp');
}

export function priceMessage(gate, quote) {
  return 'RISE signed swap reference price V1\n' + JSON.stringify({ policyDigest: gate.policyDigest, quote });
}

export async function verifiedSwapPrice(gate, input, timestamp = gate.now) {
  const quote = normalizePrice(input);
  covers(quote, timestamp);
  if (!sig(input?.signature) || !await verifyMessage({ address: gate.policy.evidenceSigner,
    message: priceMessage(gate, quote), signature: input.signature })) locked('ETH/USDC price quote not authorized by the approved evidence signer');
  return quote;
}

export function normalizeFeeAttestation(gate, raw) {
  if (raw?.chainId !== CHAIN_ID || raw?.classification !== 'external_verified_job' || !sig(raw.signature)) {
    locked('Fee credit needs an external finalized job attestation');
  }
  const attestation = {
    chainId: CHAIN_ID, policyDigest: gate.policyDigest, escrow: gate.policy.escrow,
    classification: 'external_verified_job',
    buyer: address(raw.buyer), terms: hash(raw.terms), jobId: hash(raw.jobId),
    fundingTx: hash(raw.fundingTx), settlementTx: hash(raw.settlementTx),
    quote: normalizePrice(raw.quote),
  };
  if ([gate.policy.controller, gate.policy.treasury, gate.policy.escrow, gate.policy.evidenceSigner, gate.reserve].includes(attestation.buyer)) {
    locked('Internal and treasury wallets cannot be external earnings');
  }
  return attestation;
}

export function feeMessage(attestation) {
  return 'RISE signed external-job classification V1\n' + JSON.stringify(attestation);
}

export async function verifiedFeeFromChain({ gate, client, raw }) {
  const a = normalizeFeeAttestation(gate, raw);
  if (!await verifyMessage({ address: gate.policy.evidenceSigner, message: feeMessage(a), signature: raw.signature })) {
    locked('External job classification signature is invalid');
  }
  const proof = await verifyPilotGas({
    network: 'mainnet', profile: 'measurement-v1', expectedTerms: a.terms,
    escrow: gate.policy.escrow, runtimeHash: gate.policy.runtimeSha256,
    jobId: a.jobId, fundingTx: a.fundingTx, settlementTx: a.settlementTx,
  }, (method, params) => client.request({ method, params }));
  if (proof.environment !== 'MAINNET' || proof.profile !== 'measurement-v1' || !eqHex(proof.terms, a.terms) ||
      !eqHex(proof.buyer, a.buyer) || !eqHex(proof.treasury, gate.policy.treasury) ||
      [proof.seller, proof.verifier].some(x => eqHex(x, a.buyer))) locked('External job attestation does not match verified escrow earnings');
  const relayerGas = [proof.gas.funding, proof.gas.settlement].reduce((sum, leg) =>
    eqHex(leg.paidBy, gate.policy.treasury) ? sum + quantity(leg.totalGasWei) : sum, 0n);
  const settledAt = second(Date.parse(proof.settledAt) / 1000);
  covers(a.quote, settledAt);
  return {
    evidence: {
      chainId: CHAIN_ID, asset: BASE_USDC, environment: 'MAINNET', classification: 'external_verified_job',
      kind: 'treasury_fee', finality: 'finalized', verified: true, jobId: proof.jobId, settlementTx: a.settlementTx,
      treasuryFeeAtomic: proof.payment.treasuryFeeAtomic, actualGasWei: relayerGas.toString(), settledAt,
    },
    quote: a.quote,
  };
}
