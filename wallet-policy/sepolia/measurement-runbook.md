# One-job 0.44 USDC rehearsal

The rehearsal uses `ConfiguredSingleBuyerPilot` from the same Solidity source
for Base Sepolia (84532) and Base mainnet (8453). Constructor inputs bind the
chain, native USDC, controller, treasury, verifier, cost provider, buyer and
pricing. The table limit and rolling per-buyer limit both equal the pilot's
0.440000 USDC stake. Fee on PASS is the higher of 250 bps, rounded down to
atomic units, and 0.020000 USDC. At the configured stake this pays 0.420000
to the seller and 0.020000 to the treasury. The percentage ties the floor
at 0.800000 USDC, but the pilot cannot accept jobs at that stake. There is
no batch entry point and a pilot cannot be reused after PASS, FAIL or timeout.

The tests and runner do not provision production signers, price feeds or
funds. Keep the mainnet merchant in admission-closed, receipt-recovery-only
mode while rehearsing. The testnet provider quote exercises signature and
deadline checks. It does not establish a real provider cost or mainnet gas
ceiling.

## Test and operate

Build the pinned compiler profile in `wallet-policy/foundry.toml`, then run
the Solidity tests and `npm run check`. Set `RISE_MEASUREMENT_BASE_FORK_RPC` and
`RISE_MEASUREMENT_SEPOLIA_FORK_RPC` when running the optional RPC-backed Foundry tests
against real native USDC.

Set `PILOT_SEPOLIA_PROFILE=measurement-v1` and use only dedicated Sepolia keys
in a mode-0600 file outside the checkout. Choose `PILOT_SEPOLIA_OUTCOME=pass`
for the first deployment. State is isolated by profile and outcome. Do not
reuse the legacy deployment, nonce files, or an existing public key from
another chain. Funds must be native test ETH and six-decimal Circle test USDC.

```sh
node --use-env-proxy wallet-policy/sepolia/chain.mjs status
node --use-env-proxy wallet-policy/sepolia/chain.mjs estimate-deploy
node --use-env-proxy wallet-policy/sepolia/chain.mjs deploy
node --use-env-proxy wallet-policy/sepolia/http.mjs
# From another shell with the same profile, outcome and port
curl -i http://127.0.0.1:8789/manifest
curl -i -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8789/reconcile
curl -i http://127.0.0.1:8789/reconcile
node --use-env-proxy wallet-policy/sepolia/client.mjs
```

The isolated manifest is the terms discovery endpoint. On an available
pilot, the reconciliation GET returns the real scoped 402 challenge.
Unsigned POST refuses with 403 and a discovery link. The client takes one
buyer authorization and one idempotency key through inclusion and
finalization. Repeat the exact request after finalization to verify the
duplicate cannot collect another payment. Preserve the existing client,
deployment and server journals if a network response is lost.

A separate `refund` outcome uses separate deployment and client journals.
After the PASS escrow closes, its test reserve can be returned with
`chain.mjs release-reserve` to fund the next Sepolia rehearsal. Use a second
fresh instance to exercise an actual FAIL, not a second job on the PASS
escrow. The FAIL returns the entire 0.440000 test USDC stake, pays no seller
or fee, and permanently uses the pilot. The test suite also verifies
`refundExpired` on chain state when the verifier never answers.

## Who can move funds

The designated buyer signs the order and the deployment-bound USDC receive
authorization. The relayer can submit those signatures but cannot change
their terms or sweep the buyer's balance. Settlement requires the
independent verifier's signed result. Anyone can trigger an eligible
timeout refund but cannot change the recipient or amount. The controller
can pause all activity and independently hold intake, queue, settlement
and payout. A global pause or a relevant settlement/payout hold also
blocks timeout refunds until the controller clears it. There is no admin
method to withdraw buyer principal. The configured treasury can recover
only the separate reserve cage, only when the escrow is globally paused
and has zero outstanding principal. Confirm that state and exact receiver
before using the reserve return path.

## Mainnet dry run and allowlist

```sh
node --use-env-proxy wallet-policy/measurement-plan.mjs --fixture-base
node --use-env-proxy wallet-policy/measurement-plan.mjs --config /path/to/public-role-inputs.json
```

Fixture roles demonstrate Base mainnet constructor compatibility, not a
production address or authorization. When roles are verified, the config
provides `chainId`, `caller`, `roles` (controller, treasury, verifier,
costProvider, buyer), optional `salt`, and the separately reviewed
`approvedDeployment` entry (chainId, address, initCodeHash). The CREATE2
factory must have the pinned runtime at the simulation block. Changing
constructor inputs changes the init-code hash and therefore the predicted
address even with the same factory and salt. Do not reuse the Sepolia
address as a Base mainnet allowlist entry. This program can only plan and
simulate. It cannot transmit a transaction.

Before any mainnet funding, bind the real addresses, compare the address
and init-code hash to the authoritative allowlist, simulate actual
deployment calldata, and obtain a signed cost ceiling from the independent
provider. Existing per-category cost ceilings still apply. Do not enter
a made-up quote or assume the testnet quote covers differences. Price
mainnet L2 execution, L1 data and any operator charge separately. A Base
base-fee scenario using measured Sepolia gas units is not a forecast of
all-in mainnet gas. Keep deployment gas separate from recurring job
economics.
