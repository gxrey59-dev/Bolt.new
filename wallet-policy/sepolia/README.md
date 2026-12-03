# RISE Base Sepolia rehearsal

This runner uses chain 84532 and native Circle test USDC. Its HTTP route is
served independently from the production merchant. Bind a staging proxy
only if needed. The built-in server listens on loopback, and requests and
responses follow the same 402 transport, buyer-authorized deposit, signed
settlement and finalized 200 sequence. The scheme is the custom RISE
escrow scheme. A stock x402 exact facilitator cannot submit this order.

From the repository root, build the wallet and install the isolated runner:

```sh
forge build --root wallet-policy
npm ci --prefix wallet-policy/sepolia
```

Use five dedicated testnet-only keys for `relayer`, `buyer`, `seller`,
`verifier`, and `quoteIssuer`. Store them in a private 0600 JSON file outside
the repo. The relayer is the controller and treasury for this internal
proof. It needs faucet test ETH for gas and at least 4.20 test USDC for the
separate reserve and buyer. The program pins the Base Sepolia chain and
fails closed before deployment if faucet funds haven't arrived.

```sh
export PILOT_SEPOLIA_RPC=https://base-sepolia-rpc.publicnode.com
export PILOT_SEPOLIA_KEYS=/tmp/rise-sepolia-private/keys.json
node --use-env-proxy wallet-policy/sepolia/chain.mjs status
node --use-env-proxy wallet-policy/sepolia/chain.mjs deploy
node --use-env-proxy wallet-policy/sepolia/http.mjs
# From another shell with the same environment
node --use-env-proxy wallet-policy/sepolia/client.mjs
```

The client prints the 402, then posts the same signed request until it can
read a finalized signed 200. The default ledger and submission journal is
`/tmp/rise-sepolia-private/journal.json`. Run one server per journal.
The entries balance in test USDC and use the `internal_proof`
classification. Sandbox postings never enter the mainnet operator ledger.
If a submission response is lost before its hash is journaled, recover the
hash from the deployed escrow's job events before making any new submission.

To validate the read-only fee parser separately against a known unrelated
Sepolia transaction:

```sh
BASE_RPC_URL="$PILOT_SEPOLIA_RPC" node --use-env-proxy wallet-policy/pilot-gas.mjs \
  --sepolia --receipt-only 0x11b15e63b152cf228817e10e07100c0902b76746ccb6ee27c51c8c28ee4e26cc
```

This verifies the Base receipt fields with a historical fee read. It does
not measure a RISE job or a mainnet margin.
