# Wallet intent journal

This migration is staging only. It does not link a wallet, provision a signing key, send x402 payment, submit a spot order, or transfer funds. All four execution capability rows start disabled, and no operation can enable them or mark a wallet independently verified.

`public.rise_wallet_intents(a text, actor uuid, x jsonb)` is callable only by the Supabase service role. The Edge layer must derive `actor` from a verified owner session and never accept it from client input. Every call is scoped by `projectKey`. Expose only snapshot, register_account, configure, request, approve and reject to the owner. Claim and finish are for a future separately authenticated executor, never a general client operation.

## Payloads

- `register_account`: accountId (UUID), kind (`base_wallet` or `binance_us_spot`), locator (Base public address or opaque `binance-us:account-…` reference). Registration is not ownership verification. No API credentials are accepted.
- `configure`: accountId, action, mode (`manual`, `approval`, `capped_auto`), capMinor (integer string or null), allowedTargets. Unattended actions require a finite cap and at least one allowlisted target. Wallet sign-in is never unattended and requires explicit HTTPS origins.
- `request`: accountId, key (UUID idempotency key), action, amountMinor (integer string) and action-specific payload. Exact quote and canonical parameters are SHA-256 fingerprinted. Reusing the UUID with different terms fails. Any new claim expires after 15 minutes.
- `approve` or `reject`: intentId and exact digest. Approval applies only to this intent. Revoking or changing policy invalidates claims on previously staged terms.
- `claim`: intentId and digest. Requires independently verified ownership, enabled action executor, an eligible policy mode and state, unchanged policy, nonexpired request, and capacity under any cap.
- `finish`: intentId, executionToken, outcome (`confirmed`, `definitive_failure`, `ambiguous`), evidenceId, actualMinor for confirmed only. The provider is not contacted by this migration. The future executor must independently verify the evidence before calling this function.

| Action | Canonical input | Unit |
| --- | --- | --- |
| prepare_sign_exact_x402 | to, resource (HTTPS URL without credentials, query or fragment), requestHash | USDC / 6 decimals on Base |
| transfer_base_usdc | to | USDC / 6 decimals on Base |
| trade_spot | symbol (USDT quote), side (buy/sell), limitPriceMinor, quantityMinor | USDT quote and unit quantity, each / 6 decimals; amount must equal ceiling of limit price × quantity before fees |
| sign_wallet_signin | origin and nonce (8–64 alphanumeric); no raw message or signature | zero |

Ambiguous requests remain held and consume available finite budget across UTC boundaries. Only verified definitive failure releases the hold. Settlement of exact actions must match the exact amount. Base token and chain are pinned. This does not replace a wallet-provider policy or venue order-size checks.
