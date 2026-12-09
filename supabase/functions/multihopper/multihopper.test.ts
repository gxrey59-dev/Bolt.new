// Unit tests for the MultiHopper pure helpers (fees.ts). Run by
// `npm test` (node --test with --experimental-strip-types).
import test from "node:test";
import assert from "node:assert/strict";
import {
  SOL_MINT,
  amountRawToTokens,
  localFeeEstimate,
  resolveEndpoint,
  validateRouteInput,
} from "./fees.ts";

const WALLET_A = "D9VA5Yz6Y5e6zxdWLJ8pSc4SGrPMgsV1sU6DB1DGWKwa";
const WALLET_B = "7wqP9wt5yWQ7Mzf1J8Q4J7gY9E1eP8x5NsQmY1rN2d3G";
const WALLET_C = "7pBqizvE8vQZ29F49NWSu9cho3s7M9SqJyNN1UoQyQ2u";

test("resolveEndpoint maps key prefixes to the right cluster", () => {
  assert.deepEqual(resolveEndpoint("mh_test_abc"), {
    mode: "test",
    baseUrl: "https://devnet.multihopper.com/api/v1",
  });
  assert.deepEqual(resolveEndpoint("mh_live_abc"), {
    mode: "live",
    baseUrl: "https://multihopper.com/api/v1",
  });
  assert.equal(resolveEndpoint(null), null);
  assert.equal(resolveEndpoint(""), null);
  assert.equal(resolveEndpoint("sk-something"), null);
});

test("amountRawToTokens converts without float error", () => {
  assert.equal(amountRawToTokens("1000000000", 9), "1");
  assert.equal(amountRawToTokens("1500000000", 9), "1.5");
  assert.equal(amountRawToTokens("1000000", 6), "1");
  assert.equal(amountRawToTokens("1000001", 6), "1.000001");
  assert.equal(amountRawToTokens("890880", 9), "0.00089088");
});

test("localFeeEstimate charges 0.5% on the post-fee hop amount, per the API spec", () => {
  // OpenAPI FeeEstimate: percentFeeRaw = floor(hopAmountRaw × 50 / 10000).
  // The fee is the fixed point of fee = floor((amount - fee) × 50 / 10000),
  // not 0.5% of the gross amount (that overstated the fee by 25,000
  // lamports on 1 SOL and the integrator share with it).
  const est = localFeeEstimate("1000000000", 3);
  assert.equal(est.source, "local");
  assert.equal(est.percentFeeBps, 50);
  assert.equal(est.percentFeeRaw, "4975124");
  assert.equal(est.integratorPercentShare, "2487562");
  assert.equal(est.hopAmountRaw, "995024876");
  assert.equal(est.recipientReceivesRaw, "995024876");
  assert.equal(est.flatFeeLamports, null);
  assert.match(est.flatFeeNote, /live estimate/);
});

test("localFeeEstimate matches the API fee formula at any amount", () => {
  for (const amountRaw of ["1", "19999", "2039280", "1000000", "123456789", "1000000000", "18446744073709551615"]) {
    const est = localFeeEstimate(amountRaw, 3);
    const hop = BigInt(est.hopAmountRaw);
    assert.equal(est.percentFeeRaw, ((hop * 50n) / 10000n).toString(), `fee formula for ${amountRaw}`);
    assert.equal(est.integratorPercentShare, (BigInt(est.percentFeeRaw) / 2n).toString(), `share for ${amountRaw}`);
    assert.equal((hop + BigInt(est.percentFeeRaw)).toString(), amountRaw, `hop + fee = amount for ${amountRaw}`);
  }
});

test("validateRouteInput accepts a valid single-recipient route", () => {
  assert.equal(
    validateRouteInput({
      tokenMint: SOL_MINT,
      amountRaw: "1000000000",
      sourceOwner: WALLET_A,
      recipientWallet: WALLET_B,
      hops: 3,
    }),
    null,
  );
});

test("validateRouteInput accepts a valid multi-destination route", () => {
  assert.equal(
    validateRouteInput({
      tokenMint: SOL_MINT,
      amountRaw: "1000000000",
      sourceOwner: WALLET_A,
      destinations: [
        { wallet: WALLET_B, amountRaw: "600000000" },
        { wallet: WALLET_C, amountRaw: "400000000" },
      ],
      hops: 3,
    }),
    null,
  );
});

test("validateRouteInput rejects bad inputs", () => {
  const base = {
    tokenMint: SOL_MINT,
    amountRaw: "1000000000",
    sourceOwner: WALLET_A,
    recipientWallet: WALLET_B,
  };
  assert.match(validateRouteInput({ ...base, tokenMint: "not-an-address" }) ?? "", /tokenMint/);
  assert.match(validateRouteInput({ ...base, amountRaw: "0" }) ?? "", /amountRaw/);
  assert.match(validateRouteInput({ ...base, amountRaw: "1.5" }) ?? "", /amountRaw/);
  assert.match(validateRouteInput({ ...base, hops: 2 }) ?? "", /hops/);
  assert.match(validateRouteInput({ ...base, hops: 11 }) ?? "", /hops/);
  assert.match(
    validateRouteInput({ ...base, recipientWallet: undefined, destinations: [] }) ?? "",
    /exactly one/,
  );
  assert.match(
    validateRouteInput({
      ...base,
      recipientWallet: undefined,
      destinations: [
        { wallet: WALLET_B, amountRaw: "600000000" },
        { wallet: WALLET_C, amountRaw: "300000000" },
      ],
    }) ?? "",
    /sum to amountRaw/,
  );
  assert.match(
    validateRouteInput({
      ...base,
      recipientWallet: undefined,
      destinations: [
        { wallet: WALLET_B, amountRaw: "500000000" },
        { wallet: WALLET_B, amountRaw: "500000000" },
      ],
    }) ?? "",
    /appears twice/,
  );
  // 21 destinations exceeds the 20 cap.
  assert.match(
    validateRouteInput({
      ...base,
      amountRaw: "21000000",
      recipientWallet: undefined,
      destinations: Array.from({ length: 21 }, (_, i) => ({
        wallet: `7wqP9wt5yWQ7Mzf1J8Q4J7gY9E1eP8x5NsQmY1rN2d${i % 10}G`,
        amountRaw: "1000",
      })),
    }) ?? "",
    /At most 20/,
  );
});

test("validateRouteInput enforces the SOL minimum principal", () => {
  // Below the 2,039,280-lamport wSOL floor: fails fast here instead of
  // failing upstream after the estimate looked fine.
  assert.match(
    validateRouteInput({
      tokenMint: SOL_MINT,
      amountRaw: "1000000",
      sourceOwner: WALLET_A,
      recipientWallet: WALLET_B,
      hops: 3,
    }) ?? "",
    /at least 2039280/,
  );
  // Exactly at the floor: accepted.
  assert.equal(
    validateRouteInput({
      tokenMint: SOL_MINT,
      amountRaw: "2039280",
      sourceOwner: WALLET_A,
      recipientWallet: WALLET_B,
      hops: 3,
    }),
    null,
  );
});

test("validateRouteInput rejects out-of-range tokenDecimals", () => {
  const base = {
    tokenMint: SOL_MINT,
    amountRaw: "1000000000",
    sourceOwner: WALLET_A,
    recipientWallet: WALLET_B,
  };
  assert.match(validateRouteInput({ ...base, tokenDecimals: 19 }) ?? "", /tokenDecimals/);
  assert.match(validateRouteInput({ ...base, tokenDecimals: -1 }) ?? "", /tokenDecimals/);
  assert.equal(validateRouteInput({ ...base, tokenDecimals: 9 }), null);
});

test("validateRouteInput enforces the SOL rent-exempt minimum per destination", () => {
  // 0.0021 SOL total (above the 0.00203928 min principal) split 3 ways;
  // after the 0.5% fee each ~0.000697 SOL share is below the 0.00089088
  // rent-exempt minimum.
  assert.match(
    validateRouteInput({
      tokenMint: SOL_MINT,
      amountRaw: "2100000",
      sourceOwner: WALLET_A,
      destinations: [
        { wallet: WALLET_B, amountRaw: "700000" },
        { wallet: WALLET_C, amountRaw: "700000" },
        { wallet: "7wqP9wt5yWQ7Mzf1J8Q4J7gY9E1eP8x5NsQmY1rN2d3H", amountRaw: "700000" },
      ],
    }) ?? "",
    /rent-exempt minimum/,
  );
});
