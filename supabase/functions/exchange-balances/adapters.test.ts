import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import { ACCOUNTS_PATH, buildCoinbaseJwt, normalizeCoinbaseBalances, pemToPkcs8, readCoinbaseBalances } from "./coinbase.ts";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const sec1Pem = privateKey.export({ format: "pem", type: "sec1" }).toString();
const pkcs8Pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const publicKey = createPublicKey(privateKey);
const keyName = "organizations/org-1/apiKeys/key-1";

function decode(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

test("normalizes Advanced Trade available and hold balances as exact strings", () => {
  assert.deepEqual(normalizeCoinbaseBalances([
    { currency: "BTC", available_balance: { value: "0.00000001", currency: "BTC" }, hold: { value: "0.00000002", currency: "BTC" } },
    { currency: "ETH", available_balance: { value: "0", currency: "ETH" }, hold: { value: "0", currency: "ETH" } },
  ]), [{ exchange: "coinbase", asset: "BTC", free: "0.00000001", locked: "0.00000002", total: "0.00000003" }]);
});

test("rejects duplicate or malformed rows instead of returning partial balances", () => {
  assert.throws(() => normalizeCoinbaseBalances([
    { currency: "USD", available_balance: { value: "1" } },
    { currency: "USD", available_balance: { value: "2" } },
  ]), /invalid balance row/);
  assert.throws(() => normalizeCoinbaseBalances([{ currency: "USD", available_balance: { value: "1e-8" } }]), /invalid balance row/);
  assert.throws(() => normalizeCoinbaseBalances({ accounts: [] }), /incomplete/);
});

test("SEC1 and PKCS#8 PEM keys, including escaped newlines, all sign verifiably", async () => {
  for (const pem of [sec1Pem, pkcs8Pem, sec1Pem.replace(/\n/g, "\\n")]) {
    const [header, payload, signature] = (await buildCoinbaseJwt(keyName, pem, "GET", ACCOUNTS_PATH)).split(".");
    assert.equal(verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
  }
  assert.throws(() => pemToPkcs8("not a key"), /not a PEM/);
});

test("JWT matches the CDP REST contract and verifies with the key's public half", async () => {
  const token = await buildCoinbaseJwt(keyName, sec1Pem, "GET", ACCOUNTS_PATH, 1_700_000_000);
  const [header, payload, signature] = token.split(".");
  assert.deepEqual({ ...decode(header), nonce: undefined }, { alg: "ES256", typ: "JWT", kid: keyName, nonce: undefined });
  assert.match(decode(header).nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual(decode(payload), { iss: "cdp", sub: keyName, nbf: 1_700_000_000, exp: 1_700_000_120, uri: "GET api.coinbase.com/api/v3/brokerage/accounts" });
  const ok = verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  assert.equal(ok, true);
});

test("reads every page with a fresh bearer JWT and only calls the read-only accounts endpoint", async () => {
  const calls: { url: string; auth: string }[] = [];
  const pages = [
    { accounts: [{ currency: "USDC", available_balance: { value: "10.5" }, hold: { value: "0" } }], has_next: true, cursor: "c2" },
    { accounts: [{ currency: "BTC", available_balance: { value: "0.1" }, hold: { value: "0.05" } }], has_next: false, cursor: "" },
  ];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get("Authorization") ?? "" });
    return new Response(JSON.stringify(pages[calls.length - 1]), { status: 200 });
  }) as typeof fetch;
  const env = (name: string) => ({ COINBASE_READONLY_API_KEY_NAME: keyName, COINBASE_READONLY_API_PRIVATE_KEY: sec1Pem } as Record<string, string>)[name];
  const balances = await readCoinbaseBalances(fetchImpl, env);
  assert.deepEqual(balances.map(row => [row.asset, row.total]), [["USDC", "10.5"], ["BTC", "0.15"]]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url.startsWith("https://api.coinbase.com/api/v3/brokerage/accounts?")));
  assert.match(calls[1].url, /cursor=c2/);
  assert.ok(calls.every(call => /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(call.auth)));
  assert.notEqual(calls[0].auth, calls[1].auth);
});

test("fails closed without credentials or on an error response", async () => {
  await assert.rejects(readCoinbaseBalances(fetch, () => undefined), /not configured/);
  const env = (name: string) => ({ COINBASE_READONLY_API_KEY_NAME: keyName, COINBASE_READONLY_API_PRIVATE_KEY: sec1Pem } as Record<string, string>)[name];
  const denied = (async () => new Response("unauthorized", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(readCoinbaseBalances(denied, env), /Coinbase returned 401/);
});
