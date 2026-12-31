# RISE Financial Vault — revenue workspace

[![Open in Bolt](https://bolt.new/static/open-in-bolt.svg)](https://bolt.new/~/sb1-gxmkdxh3)

Trading operations, exchange reconciliation, revenue reporting, and paid digital products, built with React, Vite, Supabase Edge Functions, and Stripe.

## Run locally

Use Node.js 24 or later (the version used in CI). Copy `.env.example` to `.env.local` and set the project's public Supabase URL/key. The public key enables sign-in; operator privileges are assigned server-side. Never put exchange keys, Stripe secrets, or a Supabase service-role key in a `VITE_` variable.

```bash
npm ci
npm run dev
```

Without a configured public key, the existing public telemetry service remains readable, and operator/account access shows a configuration message.

## Validation

```bash
npm run check
```

This runs frontend TypeScript, ESLint, unit and PostgreSQL transaction tests, and the production build. The test runner requires Node 24 and makes no live exchange or Stripe calls.

With Playwright and Chromium installed, build and serve the app with a test-only public key, then run the mocked all-tab browser check:

```bash
VITE_SUPABASE_ANON_KEY=fixture-key npm run build
npm run preview -- --host 127.0.0.1 --port 5174
APP_URL=http://127.0.0.1:5174 CHROMIUM_PATH=/path/to/chromium node tests/browser/all-tabs.cjs
```

The all-tab check replaces all external traffic with fixtures. It checks
desktop/mobile navigation, operator authorization headers, early balance
rendering while order history is delayed, and Polygon block arguments. It
does not place orders or establish real account balances or payment acceptance.


## Production

The existing site is published from `gh-pages`; Supabase functions and PostgreSQL cron jobs run independently of browser sessions. For GitHub Pages, build with `BASE_PATH=/Bolt.new/`.

This release changes backend contracts. Follow [RELEASE.md](docs/RELEASE.md) and [payment rollout instructions](docs/PAYMENTS_RELEASE.md) before publishing the frontend. The CI workflow validates changes and does not deploy or activate trading.

## MoltJobs headless funding preflight

Run `node scripts/moltjobs-funding-preflight.mjs` after `npm ci`. This no-credentials,
read-only check reads up to 100 open listings and checks up to five preliminary candidates.
It cross-checks the public listing detail, a pinned Base escrow contract, exact USDC deposit,
listing-bound escrow ID, and the per-job lock at a finalized block. A lock is evidence of funding
at that block, not assignment, zero bid cost, payout, or earnings. No jobs are claimed or submitted.

The hourly Bolt scout invokes the same preflight for up to three preliminary discoveries
using a single-use internal callback. Empty scans never call the funding worker. The worker
does not start jobs. To rerun the historical released-job control, pass
`--control 078f1c4a-37b9-4957-b8f7-b73dd32d90ed`; controls can never qualify for work.

## Revenue Vault and private collectibles

The Revenue Vault uses the existing Supabase operator role. Its Base USDC invoice and sweep ledger does not count trading P&L, portfolio value, transfers, leads, or game results as checkout revenue. A manual sweep requires your primary Base wallet signature. Automatic sweeps remain off.

The dashboard build does not include a storefront, collectible archive route, or legacy art. The separate archive is an operator-only workspace with no purchasing controls. Use `npm run dev:collectibles` to open the local archive on port 4176, or `npm run build:collectibles` to build it separately for restricted hosting. Do not deploy `dist-private-collectibles` as part of the dashboard.

## Bolt preview

Import this repository's `main` branch from GitHub into Bolt.new, allow dependency installation to finish, then run `npm run dev`. Open `/#play`
to try the three strategy boards without a Supabase login. No wallet or revenue
controls are mounted in this route, and its points cannot be redeemed.
Open `/#vault` after operator sign-in for checkout receipts and wallet-signed
manual sweeps. Deploy only the dashboard build to Bolt. Do not upload the
private archive build or the collector packet to its public directory.

If Bolt reports an engine warning, confirm its actual runtime with `node -v`; this project requires Node 24 or later. Do not remove the Node requirement or replace the existing Supabase project to work around an environment mismatch.

The preview is not a live payments deployment. In the Supabase project already
bound to the app, apply the new reviewed RISE migrations (vault ledger,
private archive, and wallet settings), then deploy `vault-finance` and, only for the separate archive,
`collectibles-owner`. Review the Stripe route changes before replacing existing
Edge Functions. Do not reapply old migrations or enable scheduled trading or
sweeps as part of the frontend rollout.

The wallet profile is operator-only and server-side. Configure it in the
private wallet settings table. A missing profile fails closed, with no default
destination. Base USDC checkout goes to the primary EVM wallet. Manual Base
USDC sweeps use the secondary EVM wallet. Bitcoin and Solana are read-only.
The legacy exchange and Polygon wallet outflows are also checked against the
same approved EVM pair without enabling or rerouting either rail.

### Payment-first fulfillment on Render

Render serves the checkout and operator sweep screens. The Supabase
`paid-delivery` function issues the fixed Lead Engine Kit invoice to the primary
owner wallet. Only a finalized exact Base USDC transfer can mark the linked
job fulfilled and unlock its HTML download. The scheduled job retries only
payment verification, never signing or broadcasting a transfer. Render passes
wallet-signed sweep preparation and reconciliation to the same operator-only
`vault-finance` endpoint. Configure only `RISE_SUPABASE_PUBLISHABLE_KEY` in
Render, never a service-role key or wallet secret.

### Omni controller

The Roadmap shows a symbolic $10 zillion goal separately from real ledger revenue.
The Supabase controller snapshots verified order revenue alongside completed opportunity scans without creating revenue.
A minute-level watchdog finalizes one outstanding request at a time and retries failed public-feed reads using durable backoff capped at 30 minutes.
A healthy feed is scanned hourly. The operator can also request a scan, with a five-minute minimum interval and no override of backoff.
Candidates are deduplicated within a run and shortlisted for terms review. They are not offers, applications, or payments.
Cron failures and successes leave an append-only run history. This does not protect against provider-wide outages or replace database backups and restore drills.

## Public RISE storefront

Open the public, no-login RISE landing page at `/#shop`. Its primary purchase links open the existing Fourthwall storefront at https://rise-streetwear-shop.fourthwall.com/. Product availability, prices, shipping, checkout, payment processing, and order fulfillment remain on Fourthwall; the dashboard does not claim or mirror those transactions as revenue. This landing page is a branded entry point, not a replacement checkout system.
