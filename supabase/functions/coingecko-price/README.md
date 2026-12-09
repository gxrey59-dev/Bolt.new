# coingecko-price — CoinGecko execution-quality price check

Long Tail hackathon (CoinGecko × Superteam, Trading & Financial Markets
track) requires CoinGecko data to be *core* to the product. This function
makes it core to routed payouts: a route estimate is checked against the
CoinGecko mid price, showing routed USD value, fee in USD, and whether the
fee is exactly the 0.5% it should be.

## API (operator-gated, same pattern as `multihopper`)

- `GET ?action=price` — SOL + USDC mid prices in USD from CoinGecko.
- `POST ?action=route-check` `{ token: "SOL"|"USDC", amount, fee, received }`
  — fetches the token's CoinGecko mid price and returns the execution-quality
  check (`pricecheck.ts`): `amountUsd`, `feeUsd`, `receivedUsd`,
  `feePctOfValue`, `receivedPctOfValue`, `expectedFeeUsd`, `feeDeviationUsd`.

## Source

CoinGecko free public API (`/api/v3/simple/price`), no key. The free Analyst
plan key from the Long Tail form (closes Dec 12, 2026 23:59 UTC) raises the
rate limit; without it the free tier is ~5–15 calls/min, so the UI calls it
on demand only — no polling.

## Guards

Reads only. No trades, no funds, no keys. If CoinGecko is unreachable or
rate-limited the check fails loudly; it never invents a price.
