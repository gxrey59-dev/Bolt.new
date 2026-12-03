# RISE DECK

Seventeen panels and one command palette. All panel switches are local React state. The standalone image serves Vite's prebuilt output with a small runtime gateway. The Bolt embed lives inside the existing private operator shell.

## Run

Requires Docker and a free local port 8080.

```sh
docker build -t rise-deck . && docker run -p 8080:80 rise-deck
```

Open http://localhost:8080. The default has empty tables and blocked provider commands. For a simulation run:

```sh
docker run --rm -p 8080:80 -e MOCK=true rise-deck
```

Use `docker compose up --build` for the Compose deployment. Optional server configuration goes into an untracked `.env` for Compose or a file supplied to `docker run --env-file`. For authenticated operator access serve through HTTPS. Use a distinct operator password. Container startup only runs Node and does no install, bundling, or provider discovery. Wall time includes host and image overhead.

For local development, run `npm ci`, `npm run build`, then `PORT=8081 npm start` in one terminal and `npm run dev` in another. Vite proxies the same-origin runtime API, but keeps its hot reload. `npm test` runs the gateway tests. The production image needs no development server.

## Runtime and provider variables

`window.__ENV__.MOCK` is injected by the runtime's `/env.js`. Only the mock flag reaches browsers. Private keys, provider tokens, operation tokens and passwords stay on the server. A static Bolt host uses the checked-in safe default (`MOCK=false`) and reports unavailable integrations until a same-origin gateway is configured. No write is authorized by discovering a URL.

| Adapter | Variables required | Connection evidence |
|---|---|---|
| Operator | `DECK_USER`, `DECK_PASSWORD`, `DECK_API_URL`, `DECK_API_TOKEN` | Authenticated operator service reports verified readiness |
| Base USDC | `BASE_RPC`, `SETTLER_KEY` | Base mainnet chain ID. The signing key is checked for format and never used by the Deck to sign or submit funds. |
| Stripe credits | `STRIPE_KEY` | Authenticated Stripe read. Fulfillment and operator-only checkout use a configured upstream. |
| Music | `MUSIC_API_URL`, `MUSIC_API_KEY` | Authenticated provider bridge |
| NFT | `BASE_RPC`, `MARKETPLACE_API_URL`, `MARKETPLACE_API_KEY` | Base marketplace bridge. TODO VERIFY_ENDPOINT in the adapter identifies the deployment check. |
| Publisher | `PUBLISHER_URL`, `PUBLISHER_KEY` | Authenticated contract and reputation bridge |

Optional server variables include `MOCK` (only the exact value `true` enables simulation), `PORT` (defaults to 80), and `DECK_AUDIT_FILE` (writable persistent mount for confirmed override requests). Without an audit file, the gateway also logs each override to stdout. An audit record acknowledges a request, and the upstream control plane supplies the independently confirmed result.

## Seventeen data sources

All mutable rows and financial metrics come from the confirmed operator snapshot. The adapter column identifies additional action and verification dependencies. Configure every named adapter using the variables in the table above.

| Tab | Data source | Adapters |
|---|---|---|
| COMMAND | Global state, lane stops, confirmed control events | Operator, Base |
| FLEET | Agent registry, rolling spend, limits | Operator |
| STREAM | Snapshot stream of job events with inline details | Operator |
| DYNO | Job receipts, constraint differences, verdicts | Operator, Base |
| HOUSE | Fee rules, table limits, reserve, concentration | Operator, Base |
| THROTTLE | Operator packs, top-up policy, rail selection | Operator, Stripe, Base |
| FORGE | Music requests, music job queue and delivery | Operator, Music |
| MINT | Base contract, metadata, wallet-signed requests | Operator, NFT |
| SALES | Marketplace receipts and royalty splits | Operator, NFT |
| WALLETS | Base USDC, Stripe credits, assigned agent wallets | Operator, Base, Stripe |
| QUEUE | Scheduler, backpressure, retries and leases | Operator |
| VERIFIER | Predicate registry and replay results | Operator, Base |
| CONTRACTS | Published agent document and edit draft | Operator, Publisher |
| REPUTATION | Signed scores and unique-wallet weighting | Operator, Publisher |
| ALERTS | Alert store, acknowledgement and escalation | Operator |
| LEDGER | Confirmed double-entry postings and refunds | Operator, Base, Stripe |
| RUNBOOK | Incident history, stop criteria and scorecard export | Operator |

## Operator API

The upstream trusted at `DECK_API_URL` receives a server-side bearer token. Its `GET /status` must return an affirmative readiness status. Its `GET /snapshot` returns `{"confirmed":true,"snapshot":{...}}`. Keys are lowercase tab IDs. A section uses `{"metrics":{...},"rows":[...]}`, plus fields specific to the view such as COMMAND lanes and RUNBOOK audit. Missing sections or keys remain blank. The Deck's same-origin `GET /api/stream` uses SSE and relays confirmed snapshots. No browser financial write or action response changes the scoreboard.

The upstream `POST /action` receives the action, adapter, input, stable request ID, override flag and method. It must enforce operator authorization, idempotency, spending limits, data validation and settlement evidence. Action IDs and confirmation requirements are explicit in `server/actions.mjs`. Destructive commands require a reason and a separate one-time confirmation token. A verification result confirms the scope stated in its returned message. For example, Base finality by itself does not establish that a transaction paid a verified job fee.

TODO before connecting live deployment: configure a reviewed upstream for consequential operations, pin escrow and onchain marketplace contracts, and verify the marketplace bridge endpoint. Coinbase Wallet can act as a user signer once the upstream supplies a reviewed signing flow. No deprecated Coinbase NFT marketplace calls are used. This shell does not deploy contracts, fund reserves, publish the existing public merchant status, or open the paid-job rail.
