# Rent-Reclaim Bot — Kora Operators

Automated rent-reclaim bot for Kora operators on Solana, built for Pit Lane.
It scans a wallet for reclaimable rent, explains every decision, and
prepares reclaims the operator confirms one by one. It is **simulation-first**:
scans and unsigned transactions only — the server never signs, never
broadcasts, and never closes anything by itself.

## ⚠️ Listing status — READ FIRST (verified 2026-12-09)

- **Listing:** https://superteam.fun/earn/listing/beginner-developer-challenge-automated-rent-reclaim-bot-for-kora-operators
- **Sponsor:** Superteam Nigeria. **Prize pool: $1,000 USDC**
  (1st 500 / 2nd 300 / 3rd 200).
- **Published:** Jan 15, 2026. **Winner announcement: Feb 14, 2026.**
- **This bounty is CONCLUDED.** Per Superteam Nigeria's February recap,
  the winners were **xavierScript (1st), VictorShallang (2nd),
  inspiration_gx (3rd)**. There is no open submission window to enter.
- This code was still built as a complete, working tool for Kora operators.
  **Do not submit it to this listing** — there is nothing to submit to.
  If a similar Kora bounty reopens, this is ready to adapt.

## How Kora works, and where rent locking happens

Kora is Solana's infrastructure for gasless transactions. Instead of making
users hold SOL to pay fees, an app routes user transactions through a Kora
node, which sponsors them: the Kora operator's fee-payer key pays the
actual SOL fees (and any account-creation rent) on the user's behalf, and
the user pays the app in whatever token the app prefers.

Solana accounts cost rent. Every account must hold a minimum SOL balance
(the "rent-exempt minimum", roughly 0.00696 SOL per kilobyte) simply to
exist. A standard SPL token account is 165 bytes, so its rent-exempt
minimum is 2,039,280 lamports (0.00203928 SOL). When a Kora-sponsored
transaction creates an account — a token account, an associated token
account, a program account — that rent comes out of the operator's pocket
and stays locked inside the new account.

Over time many of those accounts become inactive, empty, or closed. The
rent does not come back by itself. If the user closes their own token
account, the rent goes to whoever the closer names as destination — usually
the user, not the operator who paid it. If nobody closes it, the rent just
sits there. Operators who never track this lose SOL silently, account by
account. That silent capital loss is the problem this bot solves: it finds
the locked rent, tells the operator where it is and why it is (or is not)
reclaimable, and prepares the reclaim.

### The one rule that shapes the whole design

Only the account **owner** — or an account's designated **close authority**
— can execute the Token Program `CloseAccount` instruction. The person who
paid the rent cannot close someone else's account. So in practice:

- Accounts the operator **owns** (operator-created vault, treasury, or
  program accounts) can be closed by the operator, and the rent returns to
  the operator treasury. The bot prepares those closes.
- Accounts **users own** can only be closed by the user. The bot can
  monitor them, report the locked rent, and alert the operator — it cannot
  take the rent. (The bounty organizers confirmed pure
  monitoring/alerting is acceptable for exactly this reason.)
- MultiHopper transfer step accounts are a third case: when a routed
  transfer closes its on-chain step accounts, the rent can be reclaimed
  through MultiHopper's `/reclaim-rent/prepare` + `/reclaim-rent/confirm`
  endpoints. The bot supports that path too.

The bot never pretends otherwise: every scanned account carries a status
(`eligible`, `needs-review`, `active`, `already-closed`) and a plain-language
reason.

## How it works

```
operator ──► scan { wallet, network }
                │  public Solana RPC — getProgramAccounts (Token + Token-2022,
                │  memcmp owner = wallet) → parse each 165-byte account →
                │  zero balance? owner = wallet? idle 7+ days?
                ▼
         summary: reclaimable vs locked SOL, per-account reasons
                │
                ├─► prepare-close { wallet, account, destination, confirmClose: true }
                │     → UNSIGNED CloseAccount tx (base64) — operator signs + broadcasts
                │
                └─► reclaim-prepare { transferId } → MultiHopper /reclaim-rent/prepare
                      → operator signs + broadcasts → reclaim-confirm { transferId, signatures }
```

- `rent.ts` — pure helpers: token-account parsing (mint 0..32, owner 32..64,
  amount u64 LE at 64, state u8 at 108), base58, classification rules,
  summary math. No network.
- `solana.ts` — public RPC client (devnet `https://api.devnet.solana.com`,
  mainnet `https://api.mainnet-beta.solana.com`; reads are free, no key) +
  the unsigned `CloseAccount` transaction builder (`@solana/web3.js`).
- `reclaim.ts` — MultiHopper reclaim-rent client (mirrors the transport in
  `supabase/functions/multihopper/multihopper.ts`).
- `index.ts` — operator-gated edge function (same pattern as the
  `multihopper` function: `auth.getUser` + `app_operators` table, CORS,
  JSON replies).

## Actions

| Action | Method | Notes |
|---|---|---|
| `status` | GET | Mode, listing status, MultiHopper config. |
| `scan` | POST | `{ wallet, network?: "devnet" \| "mainnet" }` — default devnet. Free RPC reads; no key needed. |
| `prepare-close` | POST | `{ wallet, account, destination?, network?, confirmClose: true }` — returns an unsigned base64 transaction. Re-verifies zero balance + ownership on chain first. |
| `reclaim-prepare` | POST | `{ transferId }` — MultiHopper reclaim bundle (needs `MULTIHOPPER_API_KEY`). |
| `reclaim-confirm` | POST | `{ transferId, signatures, confirmReclaim: true }` — after the operator broadcasts. |
| `list` | GET | Last 20 recorded scans (empty until the table below exists). |

## Run on devnet

```bash
# 1. Deploy (from the repo root; parent runs this — do not deploy from here)
supabase functions deploy rent-reclaim-bot

# 2. Scan a wallet (operator JWT required; no MultiHopper key needed)
curl -X POST "$SUPABASE_URL/functions/v1/rent-reclaim-bot?action=scan" \
  -H "Authorization: Bearer $OPERATOR_JWT" -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"wallet": "<SOLANA_WALLET_ADDRESS>", "network": "devnet"}'

# 3. Prepare a close for one eligible account (unsigned — sign it yourself)
curl -X POST "$SUPABASE_URL/functions/v1/rent-reclaim-bot?action=prepare-close" \
  -H "Authorization: Bearer $OPERATOR_JWT" -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"wallet": "<OWNER_WALLET>", "account": "<TOKEN_ACCOUNT>", "network": "devnet", "confirmClose": true}'

# 4. MultiHopper reclaim needs a test key (devnet, play money)
supabase secrets set MULTIHOPPER_API_KEY=mh_test_...
```

## Going live (Popeye's call, never automatic)

- MultiHopper reclaim on mainnet needs `RENT_RECLAIM_LIVE_ENABLED=true`
  **and** `MULTIHOPPER_LIVE_ENABLED=true` (Supabase secrets), plus
  `{ "confirmReclaim": true }` on every confirm call.
- Direct closes need no live secret: the prepared transaction is network-bound
  (devnet blockhash) and only the owner wallet can sign it — but always
  scan on mainnet first and confirm each account individually. Closing is
  irreversible.

## Storage (optional — scans work without it)

```sql
create table if not exists public.rent_reclaim_scans (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  network text not null,
  mode text not null,
  summary jsonb not null default '{}'::jsonb,
  sol_balance numeric,
  created_at timestamptz not null default now()
);

create table if not exists public.rent_reclaim_items (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  network text not null,
  address text not null,
  program text not null,
  owner text not null,
  mint text not null,
  token_balance_raw text not null,
  state text not null,
  rent_lamports bigint not null,
  last_activity_days_ago numeric,
  status text not null,
  reason text not null,
  created_at timestamptz not null default now()
);
```

Until these tables exist, `scan` still returns the full result and `list`
returns `persisted: false` — persistence is best-effort, never a blocker.

## Deep-dive content piece (listing requirement, if a Kora bounty reopens)

The listing asks for a video or written deep-dive explaining the approach.
That is a Popeye-only deliverable (his voice, his walkthrough — and, if
selected, a live walkthrough presentation). Suggested outline, grounded in
this implementation:

1. Kora sponsorship in 2 minutes: fee payer, rent on account creation.
2. The silent-loss math: 165-byte token account = 0.00203928 SOL each.
3. The ownership rule: why only the owner/close authority can reclaim.
4. Demo: scan a devnet wallet, read the per-account reasons, prepare one
   unsigned close, sign it in the wallet, watch the rent land.
5. MultiHopper reclaim path for routed-transfer step accounts.

## What was NOT verified

- Nothing here has run against a live wallet or live MultiHopper: no
  `MULTIHOPPER_API_KEY` exists yet, and no operator wallet was scanned.
  The RPC endpoints are the public Solana ones; the parsing follows the
  documented SPL token account layout and the rent-exempt minimum is
  fetched from the RPC itself (with the documented 165-byte constant as
  fallback), but an end-to-end devnet scan + close has not been run.
- The MultiHopper reclaim endpoints (`/transfers/:id/reclaim-rent/prepare`
  and `/confirm`) are confirmed to exist in MultiHopper's published
  OpenAPI 3.1 spec and docs (error MH_082 = "nothing to reclaim"), but
  their exact request/response shapes are untested without a key.
- The listing is concluded — winners announced Feb 14, 2026 — so there is
  no submission to make. Do not submit.
