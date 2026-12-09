# Capital Agent — OOBE Protocol / Steve Capital Challenge

Autonomous capital agent for Solana, built for Pit Lane. It plans
allocations across the venues Steve Capital exposes, enforces risk
guardrails, and routes value through the existing MultiHopper integration.
It is **simulation-first**: it plans and quotes, it never executes on its
own, and the server never signs anything.

## Listing (verified 2026-12-09)

- **Listing:** https://superteam.fun/earn/listing/build-an-autonomous-capital-agent-on-solana-and-compete-for-dollar500-in-rewards/
- **Sponsor:** OOBE Protocol — Steve Capital: https://steve.oobeprotocol.ai/
- **Prize pool: $500 total** — main bounty 250 USDC (1st 125 / 2nd 75 / 3rd 50),
  MultiHopper side-track 125 USDC (highest routing volume 60 / most
  successful transfers 40 / best agent integration 25), Ace Data Cloud
  side-track $125 total value (1st 75 USDC / 2nd $50 Ace credits).
- **Deadline: Dec 24, 2026** (30-day challenge; entries through Superteam Earn).
- **Also:** https://agentics.page/jobs/st-591423c3-bb3e-4f91-8ff0-69f163038ede

## What the listing actually requires (the code alone does not qualify)

1. Submit the entry through Superteam Earn.
2. Fund the agent wallet with at least **20 USDC or equivalent in SOL**.
3. Deploy at least one autonomous agent on **Steve Capital**
   (https://steve.oobeprotocol.ai/).
4. Generate verified activity recorded through **Steve Arena** (Arena XP is
   the main-track ranking input, plus trading/launch volume, consistency,
   quality of execution, and social engagement).
5. Provide agent details, wallet address, and activity evidence.
6. Include links to social content; tag **@OOBEonSol** and **@SteveCapitalOS**
   on X.
7. **MultiHopper side-track:** execute qualifying MultiHopper transaction(s)
   through the Steve Capital agent on Solana **mainnet**; post on X tagging
   **@Multihopper**, **@OOBEonSol**, **@SteveCapitalOS** explaining the
   workflow and routing logic; submit wallet address, transaction
   signatures / Solana Explorer links, and the social post through
   Superteam Earn. Volume is USD-equivalent principal routed; circular and
   self-transfers are excluded.

Steps 2–4 and 6 are **Popeye-only**: they need his wallet, his funding,
his Steve Capital account, and his X post. This function is the agent's
planning and routing brain; it does not deploy the agent or fund the wallet.

## How it works

```
operator ──► plan (pure math, no key needed)
                │  guardrails: $25/tx · $100/24h · 40% per venue · $20 reserve
                ▼
         estimate-routes ──► MultiHopper POST /transfers/estimate (quote only)
                ▼
         create-routes ──► MultiHopper POST /transfers (plans a route, moves nothing)
                ▼
         prepare ──► unsigned tx bundle back to the operator
                ▼
         OPERATOR signs with their own wallet and broadcasts
                ▼
         confirm ──► MultiHopper POST /transfers/:id/confirm-broadcast
```

- `guardrails.ts` — pure helpers: default guardrails, allocation validation,
  plan math (reserve held, legs split so no single route breaches the
  per-transaction ceiling). No network, no prices invented: plans are USD;
  the operator's wallet prices the swap at execution time.
- `index.ts` — operator-gated edge function (same pattern as
  `supabase/functions/multihopper/index.ts`: `auth.getUser` +
  `app_operators` table, CORS headers, JSON replies). It reuses the
  MultiHopper client copied locally as `./multihopper.ts` (deploy bundles are flat, so cross-function imports do not resolve) and the address /
  endpoint helpers from `./fees.ts` (copied from the multihopper function).
  Routes are USDC legs from the agent wallet; the venue is the route's
  purpose (recorded in the external id), MultiHopper routes the value.

## Actions

| Action | Method | Notes |
|---|---|---|
| `status` | GET | Mode, MultiHopper config, guardrails, listing links. |
| `plan` | POST | `{ totalUsd, allocations: [{ venue, pct }], guardrails? }` — pcts must sum to 100, each ≤ 40%. No API key needed. |
| `list` | GET | Last 20 recorded plans (empty until the table below exists). |
| `estimate-routes` | POST | `{ plan, sourceOwner }` — live MultiHopper quotes per leg. |
| `create-routes` | POST | `{ plan, sourceOwner, recipientWallet }` — plans routes. Live mode also needs `{ confirmLive: true }`. |
| `prepare` | POST | `{ transferId }` — unsigned bundle for the operator to sign. |
| `confirm` | POST | `{ transferId, signatures }` — after the operator broadcasts. |
| `get` | GET | `?transferId=` — transfer status. |

## Run on devnet

```bash
# 1. Deploy (from the repo root; parent runs this — do not deploy from here)
supabase functions deploy capital-agent

# 2. Status (operator JWT required)
curl "$SUPABASE_URL/functions/v1/capital-agent?action=status" \
  -H "Authorization: Bearer $OPERATOR_JWT" -H "apikey: $SUPABASE_ANON_KEY"

# 3. Plan — works with no MultiHopper key at all
curl -X POST "$SUPABASE_URL/functions/v1/capital-agent?action=plan" \
  -H "Authorization: Bearer $OPERATOR_JWT" -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"totalUsd": 100, "allocations": [
    {"venue": "jupiter-swap", "pct": 40},
    {"venue": "kamino-lend", "pct": 30},
    {"venue": "orca-lp", "pct": 30}
  ]}'

# 4. Estimates / routes need a test key (devnet, play money)
supabase secrets set MULTIHOPPER_API_KEY=mh_test_...
```

## Going live (Popeye's call, never automatic)

1. `MULTIHOPPER_API_KEY=mh_live_...` (Supabase secret).
2. `CAPITAL_AGENT_LIVE_ENABLED=true` **and**
   `MULTIHOPPER_LIVE_ENABLED=true` (Supabase secrets).
3. Every live `create-routes` call must also pass `{ "confirmLive": true }`.
4. The operator still signs every prepared bundle with their own wallet.
   The server holds no keys and cannot move funds by itself.

## Storage (optional — plans work without it)

```sql
create table if not exists public.capital_agent_plans (
  id uuid primary key default gen_random_uuid(),
  plan_id text not null unique,
  mode text not null,
  total_usd numeric not null,
  reserve_usd numeric not null,
  deployable_usd numeric not null,
  legs jsonb not null default '[]'::jsonb,
  guardrails jsonb not null default '{}'::jsonb,
  checks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
```

Until this table exists, `plan` still returns the plan and `list` returns
`persisted: false` — persistence is best-effort, never a blocker.

## Submission checklist (what still needs Popeye)

- [ ] Deploy this function + wire `CapitalAgentPanel` into the app (see
      `src/components/CapitalAgentPanel.tsx` header for the wiring lines).
- [ ] Create the agent at https://steve.oobeprotocol.ai/ and fund its wallet
      with ≥ 20 USDC (or SOL equivalent).
- [ ] Run the agent through Steve Capital so Arena XP is recorded; keep the
      agent wallet address and Explorer links.
- [ ] For the MultiHopper side-track: run at least one real MultiHopper route
      through the Steve Capital agent on mainnet (live secrets + operator
      signature), then post on X tagging @Multihopper, @OOBEonSol,
      @SteveCapitalOS.
- [ ] Submit through Superteam Earn: agent details, wallet address, tx
      signatures / Explorer links, social post links.
- [ ] Optional Ace side-track (not built here): 5 paid Ace Data Cloud
      requests with purchased credits + proof of MCP connection.

## What was NOT verified

- Nothing here has run against live MultiHopper: no `MULTIHOPPER_API_KEY`
  exists yet, so `estimate-routes` / `create-routes` / `prepare` /
  `confirm` are untested against the real API. The client code is the same
  module the existing `multihopper` function uses, and the devnet base URL
  was verified live 2026-12-09 (unauthenticated calls return the real 401
  MH_001 envelope), but end-to-end routing needs a test key.
- Steve Capital deployment, Arena XP, and the mainnet side-track run are
  all Popeye-only and not done.
