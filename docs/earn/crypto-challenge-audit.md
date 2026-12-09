# Crypto pieces → challenges audit (Dec 9, 2026)

Honest audit of every crypto piece in the Pit Lane app, which challenges each
one actually qualifies for, and what would have to happen for it to pay.
Nothing here guarantees revenue. See the revenue-certainty ranking at the end.

## The pieces

### 1. Trading scanner (binance-feed, 30s cadence)
- What it is: RSI/MACD/EMA/SMA/ATR/Bollinger confluence scanner, 1h candles,
  trend + BTC-regime filters, trailing stops. 102k scan rows, 92k signals.
- State: PAUSED by Popeye Dec 7 (kill switch on, paper mode, $0 live capital).
  Last trade Dec 2 (DOGE sell). Dec 7 analysis: ~$0.04/day expected at ~2
  trades/day; $1,000/month would need ~$20,600 capital at that edge.
- Challenge fit: NONE while paused. It is Binance/EVM, not Solana, so it
  cannot qualify for MultiHopper (Solana-only) or Long Tail (Solana feature).
  Do not unpause it for a challenge.

### 2. exchange-balances (Stage 1 intake)
- What it is: read-only balance fetching (Binance.US + Coinbase), v2 ACTIVE,
  returns-only; persist/reconcile half not built.
- State: Binance keys deleted Dec 9 (Binance trashed); Coinbase read-only keys
  never existed (Business application incomplete). Returns no live data now.
- Challenge fit: NONE as a standalone entry. It is infrastructure, not a
  user-facing Solana product.

### 3. Base pilot / escrow contracts
- What it is: Base pilot deployer 0x399e…c052, treasury wallet 0x4202…deb1c,
  vault-finance v11, sweep destination seed (binance-us 0xb4d70f…).
- State: pilot built, ~$0 moved, no users. Binance sweep destination is dead
  (Binance trashed Dec 9).
- Challenge fit: NONE in the current Superteam queue (all Solana). Base has
  its own builder programs, but none were in scope and none were verified.
  Do not chase Base grants on speculation.

### 4. Vault (RISE Financial Vault / Vault Lock / overseer)
- What it is: the app itself — 17-tab cockpit, overseer sandbox tables +
  function, kill switch, paper mode.
- Challenge fit: the SHELL for the entries below. It qualifies as the
  "working Solana product" for MultiHopper (via the new routed payouts) and
  Long Tail (via MultiHopper + CoinGecko data), and for the Open Innovation
  Track (AI-agent treasury).

### 5. Wallet tracking (Coinbase Wallet quickpuffin1512)
- What it is: read-only view of the Coinbase Wallet (ETH 0x399e…c052, SOL
  2JzPiG…Cxjs). Holds ~$1 dust. Everything else is locked in Binance.US.
- Challenge fit: NONE. Read-only tracking generates no volume and no users.

### 6. Marketplace surface (omni-superteam + moltjobs-funding)
- What it is: Superteam Earn bounty scout (OmegaConsole) + MoltJobs funding
  claims. omni-superteam v12 (Dec 9) falls back to the public listings feed
  when the SUPERTEAM_API_KEY is dead/absent and reports keyValid.
- Challenge fit: the SURFACE for earning — the app surfaces bounties, but
  earning requires a human (Popeye) to do the work and win. 45 Taskmarket
  leads, 0 paid/verified revenue to date.

### 7. Stripe offers (RISE)
- What it is: $75 custom graffiti name piece, $500 commission deposit,
  $25 download pack. Live Stripe payment links, zero sales to date.
- Challenge fit: NONE — it is a product, not a challenge entry. It is also
  the surest revenue mechanism in the whole app (see ranking).

## Challenge map (what was built / submitted)

| Challenge | App piece | Status Dec 9 |
|---|---|---|
| MultiHopper Build & Route | Vault + new routed payouts | BUILT, live (function v1, UI tab). NOT submitted — needs production onboarding + $100k volume + Popeye's submission. |
| Long Tail (CoinGecko × Superteam) | Vault + MultiHopper feature | Packet in prep (research agent). Key form closes Dec 12 23:59 UTC; hackathon closes Dec 15. Popeye submits. |
| OOBE Autonomous Capital Agent | New capital-agent function | Code agent building. $500, due Dec 24. Popeye submits. |
| Kora Rent-Reclaim Bot | New rent-reclaim function | Code agent building. $1,000, due (see listing). Popeye submits. |
| Raenest ($13,000) | Writing/video/animation | Drafts agent building. Due Dec 13. Popeye submits. |
| Corium ($350) / Anna AI ($250) / Burnie ($125) | X threads | Drafts agent building. Due Dec 14. Popeye submits. |
| Jup Design Labs / HoneyComb / LastMint | Design | Briefs done — WARNING: all three listings appear CLOSED (2025 dates). Verify open before any drawing time. |
| Build Station Winter ($1,000) | TBD | Research agent scoping. Due Jan 19, 2027. |
| Open Innovation Track | Vault / agent treasury | Research agent scoping. |
| Pyth bounties | Research + dev | Research agent scoping. |

## Revenue-certainty ranking (most certain first)

**Dec 9, 2026 update (verified from the official campaign page
https://business.multihopper.com/build-and-route/): the MultiHopper
measurement window was Oct 21–Nov 30, 2026. December 2026 volume does NOT
count toward the $100,000 entry bar, and submissions stay open until Jan 11,
2027 only for products that already hit $100k in that window. This app had
$0 volume in the window, so the $50k prize is unreachable — do not optimize
for winning it. The live MultiHopper money path is the 0.25% integrator
share per route (rank 2 below), which still pays on real volume whenever it
happens. The cockpit's challenge card now says this instead of showing a
progress bar toward the bar.

1. **Stripe sales (RISE $75 / $500 / $25 offers) — CERTAIN on sale.**
   Money is paid by a buyer at checkout; no judge, no volume bar, no
   competition. What has to happen: a buyer must find the shop and pay.
   Reality: zero sales to date. Certain *if* a sale happens; the sale itself
   is the uncertain part.
2. **MultiHopper 0.25% integrator revenue — LIKELY only with real volume.**
   The mechanism is real (paid atomically on chain per route) and uncapped,
   but it pays 0.25% of routed volume: $100k routed = $250. Needs real users
   routing real money. The $50k prize on top needs $100k qualifying volume
   AND a top-3 traction finish AND verification. Speculative as a prize;
   the 0.25% is mechanical once volume exists.
3. **Superteam Earn bounties (Raenest, Corium, OOBE, Kora, etc.) — SPECULATIVE.**
   Each pays only if the submission wins (or places). Requires human work,
   judging, and in three design cases the listings look closed. Biggest
   near-term prize is Raenest ($13,000, due Dec 13) — but it is still a
   competition, not a payment.
4. **Long Tail hackathon — SPECULATIVE.** Prize for judged placement; needs
   the CoinGecko key form by Dec 12 and a submission by Dec 15.
5. **Trading scanner — SPECULATIVE and PAUSED.** Even unpaused, expected
   value was ~$0.04/day. It stays paused.

## What "guaranteed revenue" would actually require

Nothing in the app guarantees revenue. The closest thing to a guarantee is
a completed sale (Stripe) or a completed route (MultiHopper 0.25%) — both
require someone else's money to move first. Every prize, bounty, and
hackathon is a competition with judges and other entrants. Any feature
described as "guaranteed" without a buyer, a user, or a win is oversold.
