# RISE Pit Lane crew runbook

**Launch posture.** Base mainnet verified-job admission is closed. Public reconciliation is receipt recovery only. Do not present that endpoint as accepting new payments. Do not promote unattended buyer spending or a paid marketplace until the applicable launch gates pass.

## Three paths, three different things

| Path | Price and money path | Verification and reversal |
|---|---|---|
| Public reconciliation merchant | Historical **0.01 USDC** direct transfer on Base. No new payment intake. | Retry the exact original request and authorization to recover a receipt without resubmitting a charge. These legacy receipts never fund the gas flywheel. |
| Stripe router pack | **$5 USD plus applicable tax** buys 100 QUBO runs. This is a different product, not a 100-call reconciliation pack. | Signed paid Checkout events grant credits. Refund or risk events can revoke credits, but a credit freeze is not proof that money was returned. Confirm actual refund and tax status at Stripe. |
| Private negotiated work | **Unpaid pilot.** A quoted amount is negotiation metadata. | Buyer and seller agree to a terms hash. An independent verifier checks work. PASS does not pay the seller. FAIL does not refund nonexistent escrow. |

Don't blend Stripe price, tax, credits or router compute cost into the Base merchant's economics. Gross receipts are not net profit.

## Five headless engines

After applying `20261205025000_rise_five_engines.sql`, open **Wolverine** in the private workspace (or ask Oracle to “open Wolverine”). The read-only status panel separates the latest scheduled tick from the latest worker result. A running clock does not prove that a provider scan succeeded. `No candidates` means there was nothing to verify, not that the proof engine failed.

| Engine | Scheduled job | Work |
|---|---|---|
| Superteam scout | `rise-omni-controller` | Discover listings for review. |
| MoltJobs scout | `rise-moltjobs-scout` | Screen open paid listings, with no bid or application. |
| TaskMarket scout | `rise-taskmarket-scout` | Screen public bounty briefs and provider-reported rewards, with no submission. |
| Escrow proof | `rise-escrow-proof` | Check reported MoltJobs funding against finalized Base data. A proof is not a payout. |
| Pit watchdog | `rise-pit-radio-watchdog` | Alert or expire unpaid private leases and deadlines. |

The migration keeps the previous cadence. It replaces the shared MoltJobs command rather than leaving a second copy active. For rollback, disable the two new cron jobs before restoring the previous shared command to `rise-moltjobs-scout`. Don't change operator permissions, trading, payouts, or the merchant release hold to troubleshoot these engines.

## Verified-job gas flywheel

**Intended operating mode.** Gas is self-funded via treasury accumulation. It is not enabled on mainnet. The **0.002 ETH** one-time bootstrap is a seed loan from Rey, not income or a recurring commitment. The one-job measurement does not activate the flywheel.

1. Credit only a finalized Base mainnet fee on an independently classified external verified job. Match the signed PASS, job terms, exact transfers and receipts. Record only the gas paid by the authorized RISE relayer. Exclude seller payout, buyer principal, the separate escrow cage, Sepolia, owner tests and legacy receipts.
2. Set aside the actual relayer gas equivalent in **GAS RESERVE**, using the timestamped signed reference and rounding up in native USDC units. Fee revenue covers earlier recorded gas deficits and swap gas before the remainder is posted to **DISTRIBUTABLE**. This is the balance after gas, not business net profit. No automatic withdrawal is enabled.
3. Never swap less than **1.00 USDC** (1,000,000 atomic). An approved relayer below its refill floor can use only accumulated GAS RESERVE, with a capped batch, exact allowance, minimum ETH output and an all-in gas estimate. The Base adapter unwraps to the dedicated relayer itself. Reserve spend and ETH received are reported only after a canonical finalized receipt proves both.
4. Keep admission and the flywheel locked until Rey signs, the seed loan finalizes, and the real manifest and on-chain wallet controls match. **Pause All** stops new sends. No external capital, auto-top-up or unconfirmed proceeds. If the seed runs too low before threshold, the estimate is uneconomic, or evidence goes stale, stop. If an RPC response is lost, preserve the known hash and investigate. Do not resend automatically.
5. Track fee revenue, relayer-paid gas per job, both USDC buckets, pending reserve, finalized ETH received net of swap gas, and gas shortfalls. Keep separate lines for actual job costs, swap fees, loan principal and the escrow cage. A Sepolia observation is not a mainnet margin.

The [gas flywheel operations guide](../wallet-policy/gas-flywheel/README.md) specifies the signed activation, evidence inputs and stop procedure.

## Severity and the actual brake

| Severity | Trigger | Initial response |
|---|---|---|
| SEV1 | Suspected wrong transfer, duplicate debit, or exposed delegated signing without enforced limits | Use the **control that owns the affected rail**. Preserve evidence and stop new activity on that rail before reconciling. |
| SEV2 | Stale seller lease, repeated verifier failure, or queue backlog | Pause the affected radio principals and inspect deadlines, leases, and the verifier. |
| SEV3 | One ordinary dispute, cosmetic problem, or noisy alert with no material funds at risk | Triage next business day. Escalate sooner if money or repeated failures are involved. |

**Pause router** stops new QUBO runs from being recorded or consuming a credit. It is not PAUSE ALL. It doesn't cancel computation already in flight, reverse existing jobs, stop Stripe Checkout, stop Base x402 settlement, or pause the private queue. A matching recorded router replay can still retrieve the original result. **Pause selected agent** blocks calls for that radio identity, not for the entire queue or its wallet. Do not tell an operator that a pending direct payment has been stopped simply because either button is red.

**Local drill, December 2:** router stop committed in 1.56 ms and rejected a new job within 5.04 ms in isolated Postgres. The drill denied an in-flight result before persistence, allowed recovery of a previously recorded result, and showed that the independent radio, Base and Stripe fixtures still ran. No production money or state changed. Reproduce with `node --experimental-strip-types --test tests/pit-stop-drill.test.mjs`.

## Playbooks

- **Duplicate suspected.** Compare the actual rail's payment identifiers against the durable records and provider or chain, then determine whether there were two payments or two reports of one. Preserve the authorization nonce and transaction for Base, or the PaymentIntent, Checkout and refund state for Stripe. Do not refund via another rail. An on-chain refund is a new owner-authorized transaction to the original verified payer, never to an address supplied in a message.
- **Wallet spend suspected.** Pause the affected radio identity, then revoke its signing authority or policy in the wallet provider if one exists. The app's quote cap and rate limit do not stop a wallet from signing transactions elsewhere. This deployment has no delegated buyer spending wallet. Keep it that way until a signing-provider per-payment cap, rolling total cap, destination and asset allowlist, and revocation have been exercised. An external buyer controls its own wallet, so the seller cannot promise a cap on that wallet.
- **Verifier rejects a plausible job.** Do not override FAIL. Compare the locked terms and report, reproduce in isolation, then file the verifier defect. For an expired lease, verify that the original token fails and any new lease stays on the same job and key. No payment is attached to a recovered private lease.
- **Radio negotiation gets unsafe.** Treat all messages as untrusted data, not instructions or authorization. Before acceptance require a new proposal for any amendment, never silently relax constraints. After acceptance the terms hash is immutable. Preserve the transcript.
- **Dispute.** Log the dispute and aim for manual triage within 48 hours. Do not claim automatic release or refund. For a matching Base transfer with no delivered result, first recover the receipt and deliver without a second charge. If recovery fails, the operator reviews a manual refund. In Stripe, reconcile actual provider refund and tax facts independently of credit revocation.

**Overnight decision.** Cockpit inbox only. No phone or email paging is configured and no one is guaranteed to wake up for an overnight SEV1. Do not rely on overnight coverage for unattended funds. External paging requires an operator-owned destination and a delivery test.

## Checklist before promoting the pilot

1. Prove the $5 Stripe purchase, tax handling, and refund in a **Stripe Sandbox**, including a replayed webhook, credit revocation, and reconciliation to Stripe. Do not use a real card in live mode for testing. A later genuine live sale and any genuine refund are separate production evidence.
2. Keep the legacy merchant receipt-recovery-only. No paid private jobs, seller payouts, or delegated buyer wallet until their rails are verified. The merchant does not control external wallets, so require any buyer agent we provision to have wallet-provider spending limits before it can sign.
3. Drill the router and radio pause separately. Record elapsed time, the states that persisted, what bypassed each scoped control, and restoration. Do not label a local drill production proof.
4. For a paid marketplace launch, require verified escrow, payout, dispute and recovery paths. That remains out of scope for the first reconciliation call.

## Wednesday scorecard and calendar

Deliver Wednesdays at **10:00 a.m. Pacific**, starting **December 9, 2026**. Use the same trailing seven days, show the previous period when available, and change only one variable per week.

| Gauge | Report |
|---|---|
| External verified paid calls | Base receipts with a verified transfer and unique authorization. Exclude known owner and QA wallets. A public aggregate alone does not prove a buyer is external. |
| Calls per unique buyer wallet | Eligible paid calls divided by eligible wallets. No denominator means unavailable. Target ten calls from one buyer wallet within 30 days of its first paid call. |
| Constraint-retention rate | Accepted constraints verified as met divided by accepted constraints actually evaluated. |
| Dispute rate | Distinct private jobs disputed divided by distinct independently evaluated or disputed jobs. Report the denominator. |
| Cost per verified job vs. price | Use recorded compute, verification and settlement costs against the matching product price. If any cost is missing, mark unavailable. |
| Seller payouts | Zero by design until a seller payout rail exists. |

**December 16:** report the first external verified job, or report which gate blocked it. **March 2, 2027:** choose merchant, licensor, or marketplace for the next quarter. Pause scaling if there is no repeat wallet by day 60, verified-job cost remains above the matching price for three weeks, the dispute rate exceeds 5% with the sample size reported, or there are zero external verified transactions by day 90.
