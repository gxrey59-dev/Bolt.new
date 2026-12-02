# RISE Pit Lane crew runbook

**Launch posture.** The public reconciliation endpoint can accept a signed Base USDC authorization. No external paid call, completed Stripe purchase, Stripe Tax outcome, or refund has been observed. Do not promote unattended buyer spending or a paid marketplace until the applicable launch gates pass. This posture is a release decision, not a switch that closes the already-public endpoint.

## Three paths, three different things

| Path | Price and money path | Verification and reversal |
|---|---|---|
| Public reconciliation merchant | **0.01 USDC per call**, direct transfer on Base to the merchant. No escrow. | Validate the inputs and compute the report before attempting settlement. Deliver only after verifying the matching token transfer. A retry of the same request and authorization recovers the original receipt rather than resubmitting a charge. |
| Stripe router pack | **$5 USD plus applicable tax** buys 100 QUBO runs. This is a different product, not a 100-call reconciliation pack. | Signed paid Checkout events grant credits. Refund or risk events can revoke credits, but a credit freeze is not proof that money was returned. Confirm actual refund and tax status at Stripe. |
| Private negotiated work | **Unpaid pilot.** A quoted amount is negotiation metadata. | Buyer and seller agree to a terms hash. An independent verifier checks work. PASS does not pay the seller. FAIL does not refund nonexistent escrow. |

Use Base USDC for the first external reconciliation milestone. Don't blend the Stripe price, tax, credits, or the router's compute cost into the merchant's per-call economics. At 0.01 USDC per call, one external paid call is 0.01 USDC, and 100 calls make 1 USDC in gross receipts. Neither is automatically net profit.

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
2. Keep the external pilot merchant-only. The policy is direct payment, no escrow. No paid private jobs, seller payouts, or delegated buyer wallet until their rails are verified. The merchant does not control external wallets, so require any buyer agent we provision to have wallet-provider spending limits before it can sign.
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

**December 16:** aim for **one external verified 0.01 USDC call**, or report which gate blocked it. **March 2, 2027:** choose merchant, licensor, or marketplace for the next quarter. Pause scaling if there is no repeat wallet by day 60, verified-job cost remains above the matching price for three weeks, the dispute rate exceeds 5% with the sample size reported, or there are zero external verified transactions by day 90.
