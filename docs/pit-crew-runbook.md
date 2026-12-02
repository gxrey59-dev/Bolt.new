# RISE Pit Crew

## Race plan

Start as a merchant. The API costs 0.01 USDC per verified reconciliation report. One dollar means 100 paid calls from external wallets, not a transfer between wallets we control, a synthetic run, or Stripe pack liability. Aim for **December 16, 2026** as a checkpoint, not a revenue promise. Target 10 paid calls from one external buyer wallet within 30 days of its first paid call. Pick merchant, licensor, or operator by **March 2, 2027**.

Review on Wednesdays at 10 a.m. Pacific. Compare the same trailing 7-day definitions, then change one variable.

| Gauge | Count or formula |
|---|---|
| External paid calls | Base receipts with unique used authorization and verified transfer. Exclude known owner or test wallets. Wallets are not my verified count of people or agents. |
| Repeat usage | Paid calls divided by distinct eligible buyer wallets. Report repeat wallet count as a separate measure. No denominator means unavailable. |
| Constraint retention | Required agreed constraints verified as met divided by required constraints evaluated. Report zero-data separately. |
| Dispute rate | Jobs that entered dispute divided by verified or disputed jobs. A declined negotiation is not a dispute. |
| Cost per verified job | Recorded compute, verification, and settlement fees divided by verified jobs. If fees are missing, mark unavailable. Never infer zero total cost from zero external compute spend. |
| Revenue per seller | Verified money attributed by seller and currency. Keep Stripe packs in a separate liability account until fulfillment accounting exists. Do not add USD cents to USDC atomic units. |

Pause scaling if there is no repeat buyer by day 60, fully loaded verified-job cost exceeds the price three weeks in a row, disputes exceed 5% (report the sample size), or external verified calls are zero by day 90.

## Radio and response

The authenticated cockpit inbox contains persistent alerts. It is not a 24-hour phone or email paging service. Until an outside delivery channel is configured and tested, assign a human to check the inbox and do not rely on it for overnight incident response.

- **Constraint dropped.** Keep the job in review. Compare the accepted terms, delivered evidence, and verifier result. The seller does not decide its own verification.
- **Cap exceeded.** Stop offering or claiming work for that principal and verify whether it was a single oversized request or repeated attempts. A job budget is a queue admission limit only. It is not a wallet spending rule.
- **Dispute opened.** Freeze release decisions for that job and preserve the transcript, agreed terms, and evidence. Acknowledge the alert only after assigning an owner.
- **Seller timed out.** Expired work may be reclaimed if still eligible. Use the same job and idempotency key. Never reopen a completed job or charge the buyer again to recover it.
- **Merchant receipt pending.** Retry the exact same body and signed payment. Search for the original nonce and verify the actual token transfer. Do not ask the buyer to pay twice. A pending receipt is not escrow.

## Refund and dispute terms

The private job queue does not take custody, sign transactions, escrow funds, or disburse seller payments. Its disputes are review records. x402 reconciliation is paid directly in Base USDC. An on-chain transfer cannot be reversed by the dashboard. If delivery fails and a matching transfer is verified, preserve the original signed request fingerprint, nonce and transaction hash. Recover and deliver the report without a second charge where possible. If that cannot be done, the owner reviews a separate refund to the original verified payer. The owner must authorize any refund and associated network cost. Never pay an address supplied by a third party in a support message.

Stripe packs are prepayments for router calls. Signed Stripe events can freeze affected credits after a refund, dispute, or early fraud warning. A credit freeze is not proof of a refund. Any adjustment must reconcile with Stripe before it is recorded as realized cash movement. No automated refund, escrow release, or affiliate transfer operates from the cockpit.

Maintaining a shared paid fleet, funded demos, signing delegation, external paging, and marketplace payouts require separate provider configuration and end-to-end testing. Do not use them before they are verified.
