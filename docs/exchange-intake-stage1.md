# Exchange intake — Stage 1 (read-only balances)

`GET /functions/v1/exchange-balances/balances` (operator sign-in required)

Returns Binance.US and Coinbase spot balances as `{exchange, asset, free, locked, total}`.
Amounts are exact decimal strings copied from the exchange; nothing is converted to floats.

## Response

```json
{
  "status": "ok | partial | unavailable",
  "balances": [{ "exchange": "binance_us", "asset": "USDT", "free": "30.5", "locked": "0", "total": "30.5" }],
  "exchanges": [
    { "exchange": "binance_us", "status": "ok", "reason": null, "readOnlyVerified": false, "detail": "...", "balances": [], "fetchedAt": "..." },
    { "exchange": "coinbase", "status": "unavailable", "reason": "not_configured", "readOnlyVerified": false, "detail": "...", "balances": [], "fetchedAt": "..." }
  ],
  "fetchedAt": "..."
}
```

HTTP 200 for `ok`/`partial`, 503 for `unavailable`. A failed exchange always reports an empty
balance list plus one of: `not_configured`, `auth_failed`, `key_not_read_only`, `rate_limited`,
`timeout`, `network_error`, `exchange_error`, `invalid_response`. Simulated or cached balances are
never substituted.

## Secrets (Supabase function secrets only — never frontend, git or chat)

| Secret | What to create |
| --- | --- |
| `BINANCE_US_READONLY_API_KEY` / `BINANCE_US_READONLY_SECRET_KEY` | New Binance.US API key with **only "Read" enabled**. No trading, no withdrawals. |
| `COINBASE_READONLY_KEY_NAME` / `COINBASE_READONLY_PRIVATE_KEY` | New CDP secret API key (Ed25519 default is fine) with **View only**. Key name looks like `organizations/.../apiKeys/...`. |

These are deliberately separate from `BINANCE_API_KEY_3` (trading). The function never falls back
to trading keys.

* Coinbase: the function calls `key_permissions` first and refuses the key (`key_not_read_only`)
  if it can trade or transfer. Coinbase keys are scoped to one portfolio, so only that
  portfolio's balances are returned.
* Binance.US: no documented key-permission endpoint, so `readOnlyVerified` stays `false`.
  Confirm "Read only" in the Binance.US API settings yourself.
* IP allow-listing: Supabase Edge Functions do not have fixed egress IPs, so an IP-restricted key
  will fail with `auth_failed` here. Read-only scope is the main protection.

## Stage 1 acceptance gate

| Requirement | Status |
| --- | --- |
| Authenticated `/balances` endpoint behind operator gate | Done |
| Binance.US read-only adapter (HMAC-signed GET) | Done, tested |
| Coinbase read-only adapter (Ed25519/ECDSA JWT, pagination, view-only enforcement) | Done, tested |
| Normalized schema with exact decimals | Done, tested |
| Failure states (auth, rate limit, timeout, network, outage, malformed data) | Done, tested |
| No simulated balances on failure; credentials redacted from errors | Done, tested |
| Live balances match the exchange apps to the cent | **Pending** — needs the read-only keys set as secrets, the function deployed, and one comparison against each app |

Stages 2–5 stay locked until the live reconciliation above is signed off.

Tests: `tests/exchange-intake.test.ts` (runs in `npm test`).
