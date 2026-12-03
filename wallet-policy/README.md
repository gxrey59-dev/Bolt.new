# Verified-job wallet risk policy

**The RISE Agent Merchant HTTP service is live and serves Base mainnet receipts. Verified-job admission is closed.** The live manifest reports `escrowWallet: null`, `costUpperBoundAtomic: null`, and `receipt_recovery_only` for the legacy endpoint. A reconciliation status check (`GET /reconcile`) returns HTTP 200 with `receipt_recovery_only`. New payment requests are refused with HTTP 403 and `wallet_controls_unavailable`. Existing receipt recovery returns 503 only when its backend is unavailable. [Live merchant manifest](https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/manifest)

The approved measurement target is `src/ConfiguredSingleBuyerPilot.sol`. It uses the same source on Base mainnet and Base Sepolia with chain-specific constructor arguments and canonical USDC. The planned manifest terms are **0.44 USDC** stake, per-job limit, and 24-hour buyer limit, a **0.02 USDC fee floor** or 250 bps if greater, and at least **8.80 USDC** in the separate cage. It accepts one job and has no batch entry point. [Measurement rehearsal, authority and deployment preflight](sepolia/measurement-runbook.md)

The previously shipped fixed-price wrappers and five-buyer experiments below are not the approved measurement target. They are retained for historical tests and receipts.

BaseJobEscrow implements the abstract wallet policy for Base mainnet. Its constructor creates the reserve cage and starts paused. The harness under `test/` can mint fixture tokens and seed fixture history and must never custody real funds. The standalone cage is created by the inheriting wallet during deployment.

Prices and counters use integer native Base USDC units (six decimals). The legacy starter's fee is 250 basis points, rounded down. Its stake, table limit, and rolling daily ceiling per buyer are 0.20 USDC, with a 0.005 USDC fee. The proposed 0.004 USDC cost bound requires a provider signature before use. Job intake requires a non-expired, evidence-linked upper bound for all costs. Measured realized costs still belong on the settlement ledger. Table limits and the rolling 24-hour ceiling are immutable per wallet. The acceptance transaction checks the same limits after any signer preflight. A failed job releases open exposure without erasing authorized spend or generating fees.

The cage holds treasury funds separately. Buyer principal, unsettled fees and balances belonging to other wallets do not count. Reserves must cover 20 times the configured table maximum and all outstanding face-value exposure. The treasury can retrieve the reserve only when the wallet is paused with no outstanding jobs. The legacy starter deployment requires at least 4 USDC in its reserve cage. The approved measurement's separate 8.80 USDC reserve does not use that old limit. A receiving wallet or exchange balance does not count toward that requirement.

Concentration uses lifetime successful settlements to choose the cap for the next job. The cap is 100% for jobs 1–10, 80% for 11–50, 50% for 51–200, and 20% thereafter. The admission and settlement checks apply that cap to actual USDC volume over the trailing 30 days. At a tighter tier, a candidate can be refused if even after its settlement an incumbent would exceed the new cap. The published ladder does not make a failed job, a reserve deposit, or funds held in escrow count as settled sales. The wallet can track up to 256 buyer wallets in the rolling window to bound on-chain verification work. A slot can be reused once its trailing settled volume reaches zero.

The configured measurement pilot and the legacy one-job wrappers share the one-use funding and settlement logic. Their constructors pin the controller, treasury, verifier, quote issuer and selected buyer. It does not expose a batch path. Read the order digest with `pilotJobId(order)`. The buyer signs `PilotOrder(address buyer,address seller,uint96 stake,bytes32 terms,uint64 deadline,uint64 quoteSequence,bytes32 nonce)` under the escrow EIP-712 domain, then signs the USDC `ReceiveWithAuthorization` using that digest as the deposit nonce. The relayer calls `fundPilot`. The first successful funding consumes the pilot. A refund never reopens it. A signed verifier PASS still gates the seller payment and fee.

`src/BaseStarterEscrow.sol` preserves the existing optional five-buyer code. It is not part of the one-job deployment. If separately enabled, each buyer must independently authorize its own USDC transfer and sign the same five-order batch. The verifier signs an evidence digest attesting that all five buyers are independent external counterparties. Address uniqueness alone cannot establish that fact.

The submitter sorts the orders by ascending numeric buyer address, obtains the current quote sequence and agrees the stake, deadline and nonce with the buyers. The EIP-712 domain is the escrow's existing domain. Each buyer signs `FirstBatch(bytes32 ordersHash,uint96 stake,uint64 deadline,uint64 quoteSequence,bytes32 nonce)`, with `ordersHash = keccak256(abi.encode(orders))` over the fixed array of five (buyer, seller, terms) tuples. The verifier signs `IndependentBuyers(bytes32 batch,bytes32 evidence)`, using the struct hash from `firstBatchHash`. Agreement is conditional on all five jobs settling together. Any relayer may call `fundFirstBatch` with these six signatures.

Five independent PASS reports over the child job IDs returned by `firstJobId(batch,index)` release the five payouts together in `settleFirstBatch`. A single signed FAIL through `settle`, or a call to `refundExpired` after the common deadline, returns all five stakes and collects zero fees. Companion refunds have empty signatures. The event BatchRefunded links them to the triggering job. Admission and settlement still enforce wallet limits and stops. A live relayer must submit the transaction.

Run `forge test --root wallet-policy` and `node --test tests/rail-wallet-preflight.test.mjs tests/rail-pause.test.mjs` from the repository root. The four wallet lanes in the sandbox are intake, settlement, queue and payout. Production requires a bound wallet that routes each real action through the guard, a verified cost bound, separately funded reserves, and an independently verified, funded external buyer for the pilot. An independent verifier signs a report binding the job, parties, stake, negotiated terms and execution hash. Submission transfers the fee and net seller proceeds on PASS or refunds the buyer in the same transaction on FAIL. After expiry anyone can submit the refund. A live funded submission service is still required.


## Proposed provider quote

`quotes/provider-proposal.json` requests 4,000 atomic USDC per job across four services with zero operator debit. The proposed ceilings are procurement terms. A provider must agree to perform and sponsor the work. The wallet pins the SHA-256 digest of the exact JSON file bytes, including its final newline. Each of the four signed components must be at most 1,000 atomic USDC. The cost issuer must have a different address from the controller and treasury. A different agreement requires a reviewed wallet release.

Once an escrow exists, check its deployed bytecode, chain ID, immutable provider, and current quoteSequence. Generate the EIP-712 request with `node wallet-policy/quotes/prepare.mjs <escrow> <next-sequence> <unix-expiry>`. The provider reviews the evidence and signs with its own key. Submit to submitCostQuote and verify the successful Base receipt, contract address, sequence, costEvidence, costBound and costExpires on chain before publishing a verified cap. Neither this command nor the proposal initiates a payment.

### Private cockpit readback

For deployment, read the private controller and treasury assignments from `rise_vault_wallet_settings()` (`escrow_controller` and `escrow_treasury`). Pass these as the owner and beneficiary constructor arguments. Both are distinct roles from the independent verifier and the eventual contract address.

After a reviewed Base deployment, set `RISE_ESCROW_ADDRESS` and `RISE_ESCROW_RUNTIME_HASH` on the private readback function. Pin the Keccak-256 hash of the independently verified deployed runtime, including its immutable configuration. The endpoint reads the four wallet stops and the reserve cage balance at the same recent Base block. Missing configuration, expired quotes, inconsistent gates, and RPC failures never confirm the corresponding controls. Binding the readback does not open paid admission or enable a transaction signer.

### x402 authorization for the historical five-buyer experiment

Ordinary x402 `exact` signatures authorize a direct transfer. RISE starter
jobs use a custom escrow funding step instead. Once the starter is deployed,
an x402 resource server can advertise a RISE-specific scheme only after its
client, relayer and wallet gates are configured and independently verified.
Until then the merchant publishes closed admission and issues no payment
challenge. The stock `exact` and `batch-settlement` facilitators do not call
the RISE starter contract.

Each of the five buyers must also sign a Base USDC EIP-712
`ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)`.
Use the Base USDC token as the verifying contract, chain ID 8453, name
`USD Coin`, version `2`, that buyer as `from`, the deployed starter as
`to`, the exact job stake in atomic USDC as `value`, and the onchain
`firstJobId(batchId,index)` as the nonce. Its expiry cannot exceed the
batch deadline. Continue to obtain all five separate RISE batch consents
and the verifier's independence signature. The EOA relayer or equivalent
sponsored submitter calls `fundFirstBatchWithAuthorization` with those
signatures and five USDC authorizations in the same buyer order. Never
forward them to a generic facilitator settlement endpoint.

The wallet checks admission, deposits all five stakes atomically, and
records no fees until verified settlement. The standalone approval-based
entry point stays available. A successful relay must be confirmed against
the pinned escrow and Base receipts before a resource server reports funding
success. Neither payment authorizations nor this code provide deployment gas.

### Measure the pilot after Base finality

When there are real funding and settlement hashes, verify both against the
reviewed pilot deployment. Use the SHA-256 of the independently reviewed,
deployed runtime bytes including its immutable values. Use a Base archive RPC
if the public endpoint cannot serve historical block-hash reads.

```sh
node wallet-policy/pilot-gas.mjs --profile measurement-v1 --terms "$APPROVED_TERMS_HASH" \
  "$ESCROW" "$REVIEWED_RUNTIME_SHA256" "$JOB_ID" "$FUNDING_TX" "$SETTLEMENT_TX"
```

The report checks the Base USDC transfers, the escrow's signed PASS event,
and finality. It totals the two transactions' L2 execution, L1 data, and
operator gas in wei. Add separately measured deployment and retry fees if
reporting the fully loaded cost. The report never invents a USDC conversion.
Account for an operator-funded rehearsal as an internal proof, with no
external revenue or external buyer credit.
