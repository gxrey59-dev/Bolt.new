# Verified-job wallet risk policy

**The RISE Agent Merchant HTTP service is live and serves Base mainnet receipts. Verified-job admission is closed.** The live manifest reports `escrowWallet: null`, `costUpperBoundAtomic: null`, and `receipt_recovery_only` for the legacy endpoint. An unsigned reconciliation request returns HTTP 503 with `wallet_controls_unavailable`. [Live merchant manifest](https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/manifest)

The wallet policy is abstract and has been exercised in a sandbox. The harness under `test/` can mint fixture tokens and seed fixture history and must never custody real funds. The standalone cage is created by the inheriting wallet during deployment.

Prices and counters use integer native Base USDC units (six decimals). The fee is 250 basis points, rounded down. The minimum stake is 5 USDC. Job intake requires a non-expired, evidence-linked upper bound for all costs. Measured realized costs still belong on the settlement ledger. Table limits and the rolling 24-hour ceiling are immutable per wallet. The acceptance transaction checks the same limits after any signer preflight. A failed job releases open exposure without erasing authorized spend or generating fees.

The cage holds treasury funds separately. Buyer principal, unsettled fees and balances belonging to other wallets do not count. Reserves must cover 20 times the configured table maximum and all outstanding face-value exposure. The treasury can retrieve the reserve only when the wallet is paused with no outstanding jobs. Fixture values of 5 USDC per job, 10 USDC per wallet and 100 USDC reserve are test inputs.

Concentration uses the exact preceding 30 days of confirmed settled stake plus the requesting buyer’s pending exposure for the admission projection. The policy checks again at settlement. With no history, one payment cannot satisfy a strict 20% cap. There is no production seeding method. A simultaneous diversified first cohort would require a separately implemented atomic settlement path and independent, funded buyers.

Run `forge test --root wallet-policy` and `node --test tests/rail-wallet-preflight.test.mjs tests/rail-pause.test.mjs` from the repository root. The four wallet lanes in the sandbox are intake, settlement, queue and payout. Production requires a bound wallet that routes each real action through the guard, a verified cost bound, separately funded reserves, and evidence-linked settlement history or an atomic first cohort. No production settlement or signed refund runner is enabled by this policy.
