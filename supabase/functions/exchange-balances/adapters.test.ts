import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeBinanceBalances } from "./binance.ts";
import { normalizeCoinbaseBalances } from "./coinbase.ts";

 test("normalizes Binance free and locked balances as exact strings", () => {
  assert.deepEqual(normalizeBinanceBalances([{ asset: "USDT", free: "30.50000000", locked: "0.00000001" }]), [{
    exchange: "binance_us", asset: "USDT", free: "30.5", locked: "0.00000001", total: "30.50000001",
  }]);
});

test("normalizes Coinbase available and hold balances independently", () => {
  assert.deepEqual(normalizeCoinbaseBalances([{ currency: "BTC", available: "0.00000001", hold: "0.00000002" }]), [{
    exchange: "coinbase", asset: "BTC", free: "0.00000001", locked: "0.00000002", total: "0.00000003",
  }]);
});

test("rejects duplicate or malformed provider rows instead of returning partial balances", () => {
  assert.throws(() => normalizeBinanceBalances([
    { asset: "USDT", free: "1", locked: "0" },
    { asset: "USDT", free: "2", locked: "0" },
  ]), /invalid balance row/);
  assert.throws(() => normalizeCoinbaseBalances([{ currency: "USD", available: "1e-8", hold: "0" }]), /invalid balance row/);
});
