# Pit radio and transmission pilot

This path is deliberately separate from the live RISE headless merchant. It accepts synthetic or operator-authorized quotes only and never charges, deposits, reserves, refunds, signs, escrows, or transfers funds. USDC price fields are quotes in 6-decimal atomic units, not ledger amounts. Buyer quote limits are not wallet spend caps. It does not route to Binance or move approved owner funds.

## Roles and API

`POST /functions/v1/nitrous` uses the actual Supabase account JWT. Send `{"action":"radio","op":"…",...}`. Only an owner operator can assign a pre-existing non-operator account as a buyer, seller, independent verifier, scout, or settlement observer. Scout and settlement roles have no execution permissions in this pilot. Each seller and verifier uses a different principal. Dedicated wallets and public seller onboarding are not active.

- Operator `assign`: userId, label, role, optional maxQueue (1–64), optional maxQuoteMinor (0–1,000,000). Never send secrets in a radio message.
- Buyer `propose`: key (UUID idempotency key), sellerId, verifierId, priceMinor, asset (`USDC`), deadline (ISO timestamp within 24 hours), input (`expected` and `actual` arrays of unique IDs and integer-string `amountMinor`), and constraints drawn from `exact_reconciliation`, `all_ids`, `fixed_amount`. At least one constraint is required. Reusing a key with different terms conflicts. `fixed_amount` means the report's precise aggregate variance, not the price paid.
- Participants `message`: jobId and message (up to 500 characters). Terms are immutable. A counteroffer must be a new quote with a fresh key. Seller `accept`: jobId and exact termsHash. A valid acceptance queues the job.
- Seller `pull`: one active lease, 45 seconds maximum. A timeout permits a second pull with a fresh token. Seller `deliver`: jobId, leaseToken, result (RISE reconcile v1 report). Replaying the same result is idempotent.
- Assigned verifier `verify`: jobId. It computes the expected report independently from the locked terms, requires the whole report to match, and records retained/required constraints. No seller can self-verify. A failed verification goes to the operator inbox.
- Buyer or operator `dispute`: jobId and message. Opens a recorded dispute and sends an inbox alert. A dispute does not automatically refund anything because this path does not take payment.
- Participants `detail`: jobId. Returns negotiated terms, result when available, and the full hash-linked provenance log. The access gate is scoped to the owner's workspace and participant assignment.
- Operator `pause` or `resume`: deviceId. Operator `ack_alert`: alertId. Paused actors cannot take new actions.

## Pager playbook

The console inbox is durable. It is not email, SMS or an external on-call page. A minute-level watchdog catches missed deadlines and expired leases even when a worker disappears with no active browser.

- **Quote cap:** Review the buyer's quote and allowlist. This is rejection before work, not a wallet spend incident.
- **Lease expired:** A seller may pull the job once more before its deadline. An expired token cannot post a result. After a second timeout or the deadline, the watchdog marks the job failed. No escrow or gas to recover in this pilot.
- **Failed verification:** Inspect the job receipt and incorrect fields. Pause a repeating offender. A corrected scope needs a new proposal and acceptance.
- **Dispute:** Inspect locked terms, prior hash and result hash. No automatic money action. Any merchant refund process is separate and needs the transaction hash.

The operator cockpit shows verified/failed/disputed counts and measured constraint retention. Gross merchant receipts and buyer repeats belong to the live merchant ledger, never to these simulation quotes. Do not promote to open market until a real escrow/settlement integration and wallet-enforced controls have been tested independently.
