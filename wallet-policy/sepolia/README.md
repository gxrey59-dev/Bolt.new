# RISE Base Sepolia rehearsal

Use the [0.44 / 0.02 USDC measurement runbook](measurement-runbook.md) for the approved one-job rehearsal. The keys, bootstrap amounts and examples below describe the separate legacy 0.20 USDC profile. Do not reuse its deployment or journals for the measurement.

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
proof. It needs native test ETH for gas and at least 4.20 test USDC for the
separate reserve and buyer. The standard alternative to an ETH faucet is
the [USDC-funded gas bootstrap](./gas-bootstrap.md). The program pins the
Base Sepolia chain and fails closed before deployment if funds are missing.

```sh
export PILOT_SEPOLIA_RPC=https://base-sepolia-rpc.publicnode.com
export PILOT_SEPOLIA_KEYS=/tmp/rise-sepolia-private/keys.json
node --use-env-proxy wallet-policy/sepolia/chain.mjs status
node --use-env-proxy wallet-policy/sepolia/chain.mjs estimate-deploy
node --use-env-proxy wallet-policy/sepolia/chain.mjs deploy
node --use-env-proxy wallet-policy/sepolia/http.mjs
# From another shell with the same environment
node --use-env-proxy wallet-policy/sepolia/client.mjs
```

Deployment runs a fresh gas estimate, sets the transaction gas limit to
150% of that estimate, and checks the current L2 fee cap, L1 data fee
upper estimate, and operator fee against the balance. This check covers
contract creation only. The runner verifies runtime bytes against the
local Foundry artifact outside the Solidity immutable slots, and checks
the deployed immutable role, asset, and table values before serving.

For a temporary public test, point an HTTPS reverse proxy at the loopback
port and set the same origin in both shells. Leave the variable unset for
local runs. This setting changes the advertised URL and client destination,
while the Node server still listens only on loopback. Forward only
`GET /reconcile` and `POST /reconcile` with their request body, status and
payment headers intact. Do not proxy the key files or private journal.

```sh
export PILOT_SEPOLIA_PUBLIC_ORIGIN=https://sepolia-sandbox.example.org
```

When the execution host has only outbound HTTPS, the optional
`relay-worker.mjs` and `relay-agent.mjs` bridge the same loopback server
through a dedicated test Worker. The Worker needs a SQLite Durable Object
binding `PILOT_RELAY` using class `RehearsalRelay`, `PILOT_RELAY_ORIGIN` set
to the exact public origin, and `PILOT_RELAY_TOKEN_HASH` set to the SHA-256
hex digest of the agent's randomly generated 32-byte hex token. Store the
token itself only in a local mode-0600 file, default
`/tmp/rise-sepolia-private/relay-token`. Do not enable preview URLs or
request logs. Run the agent and HTTP listener in the same network namespace.
The agent stops after 45 minutes and the Worker holds only one request in
memory for 27 seconds. Turn off the staging route when the rehearsal ends.

The client prints the 402, then posts the same signed request until it can
read a finalized signed 200. The default ledger and submission journal is
`/tmp/rise-sepolia-private/journal.json`. Run one server per journal.
The client stores its original signed request in a separate mode-0600
journal and reuses it after a temporary failure. Never replace that
journal to recover an in-flight payment.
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
