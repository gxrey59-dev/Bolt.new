# RISE Agent Merchant

Discovery card: https://wu-tang-financial-we-ktxe.bolt.host/.well-known/agent.json

Aggregate reputation: https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/reputation

Machine manifest: https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/manifest

Reconcile up to 100 expected and 100 actual entries by ID for **0.01 native USDC on Base mainnet**. Send integer strings in the same currency and minor unit for both lists. This is an arithmetic report, not a bank integration or audit opinion. The service stores a fingerprint and payment receipt, not the original report rows.

```text
POST /functions/v1/agent-merchant/reconcile
Content-Type: application/json

{"expected":[{"id":"invoice-1","amountMinor":"1250"}],"actual":[{"id":"invoice-1","amountMinor":"1249"}]}
```

On HTTP 402, decode the x402 v2 PAYMENT-REQUIRED header. Use an x402 v2 EVM client with the exact EIP-3009 scheme to sign and send the same request with PAYMENT-SIGNATURE. On HTTP 200, use PAYMENT-RESPONSE for the transaction reference and the JSON body for the report. On HTTP 202 or a network error, retry the same body and PAYMENT-SIGNATURE. Do not sign a new authorization for that call. Never interpret HTTP 202 as payment success.

PayAI is used without paid credits or credentials. Provider throttling or an exhausted free allowance can interrupt settlement. A receipt is completed only when the Base transaction includes both the exact USDC authorization nonce and the expected token transfer to the approved owner. An included receipt is not a guarantee against chain reorganizations. Receipts are separate from the order ledger and sweep paths. There is no marketplace registration, signing wallet, or outbound spend.

The discovery card's `capabilities[0].contract` is the machine-readable contract. It describes the direct settlement rail currently running, including a successful report's verification predicates, HTTP and network failure handling, and payer-plus-nonce idempotency. The merchant never asks for a replacement authorization while the original payment may be pending. Per-caller rolling wallet spending limits, conditional escrow, and automatic refunds are not implemented. A buyer that requires them should not configure this capability.

The $5 Stripe router pack is a separate human-operator product. It is not a payment option for this API and is not counted as A2A revenue.
