# VAULT OVERSEER

God Mode for the Pit Lane app, in three layers. Route: `/#overseer`,
operator-only, MFA enforced by the server gate.

## Hard rule

God Mode can see everything and simulate everything, but it can NEVER
move real money: no real ledger writes, no real Stripe writes, no USDC
transfers, no wallet signing/broadcast, no escrow claim/submit/pay, no
automatic sweeps. Forbidden capabilities are refused by the client gate
(`src/features/overseer/overseer.ts`) AND the Edge Function
(`supabase/functions/overseer/index.ts`) before anything is attempted.

## Layers

1. **GOD VIEW** — read-only across all 17 real deck tabs
   (`src/features/master/deckSections.ts`), plus the Strategy Game on
   `#play`. Real-vs-sim KPI toggle, time scrubber, drill-down. Real data
   is read-only.
2. **GOD SANDBOX** — simulate/replay/inject/diff. Writes go only to the
   isolated sandbox tables (`overseer_sessions`, `sandbox_ledger`,
   `sandbox_payments`, `sandbox_wallets`, `sandbox_escrow`) and the audit
   table (`overseer_audit_events`). Until the function + migrations are
   deployed, the sandbox lives in-memory + localStorage and is clearly
   labelled as such.
3. **GOD GAME** — full client-side god mode for `/#play`: invincibility,
   0.25x–2x time control, AI freeze, boss spawn, debug overlay (AI state,
   RNG seed, score breakdown), God Mode++ (AI plays solver-optimal
   replies). Separate GOD leaderboard, every replay watermarked
   `GOD MODE — NON-REDEEMABLE`. Exit rule: a no-assist certification run
   under normal rules. Pass = badge only, no cash.

## 17-tab map (real deck label → God capability)

| Deck tab | God capability |
|---|---|
| COMMAND | Dashboard / Overview |
| SALES | Revenue |
| LEDGER | Vault Ledger |
| VERIFIER | Reconciliation |
| MINT | Stripe |
| HOUSE | Supabase / DB |
| FORGE | Edge Functions |
| WALLETS | Wallets / EVM |
| CONTRACTS | Base USDC |
| QUEUE | Escrow / MoltJobs |
| STREAM | Discovery / Omni |
| STRATEGY TABLE (#play) | Strategy Game |
| DYNO | Reports |
| ALERTS | Alerts |
| REPUTATION | Logs / Audit (reputation is audit-derived) |
| THROTTLE | Settings / Feature Flags |
| FLEET | Operator / Admin (kill switch lives here) |
| RUNBOOK | Runbook procedures |

## Sweep destinations — manual, operator-only

Funds are sweepable to an exchange, never automatically, never inside
God Mode. The sweep flow is unchanged: the operator reviews and signs
in their own wallet, on Base, outside any simulation
(`ManualRevenueSweep` + `vault-finance`).

- **Binance.US — CONFIGURED.** Address
  `0xb4d70fcFE953b9a563DD96Ee59D17082Db253098`, supplied by Popeye and
  **confirmed by him as a USDC on Base address**. Binance.US accepts
  USDC deposits on Base; the vault's rail is Base USDC (chain 8453,
  `0x2105`), so the network matches. Nothing has been moved to it.
- **Coinbase — alternate, NO address on file.** Popeye must paste the
  USDC deposit address from inside his Coinbase account, with Base
  selected, before it can be used.

The picker (`SweepDestinationPicker`, next to the manual sweep in the
Revenue Vault) records the destination only. It does not change where
any sweep goes.

### Backend step that remains

`vault-finance` `prepare` currently pays only the secondary EVM wallet
from `rise_vault_wallet_settings`. To make the exchange destination
live, add a `destination_id` path to `prepare`: look the row up in
`public.sweep_destinations`, validate it (exchange, `0x` address,
network `base`, asset `USDC`, operator-confirmed), build the Base USDC
transfer to that address instead of the secondary wallet, and keep the
existing `confirm`/`cancel` finality flow untouched. Do not deploy that
change without Popeye re-confirming the address on screen first.

## What is NOT deployed yet

The UI, God Game, sandbox (local), kill-switch status, and sweep
picker are live on the site. These need a Supabase deploy step:

```bash
supabase db push            # applies 20261206170000_overseer_sandbox_tables.sql
                            # and 20261206170100_sweep_destinations.sql
supabase functions deploy overseer
```

After that, the client sandbox should be switched from localStorage to
the `overseer` function (`capability: sandbox_write`). The function
requires an operator session with MFA (`aal2`) for anything beyond
`read`, and rejects sessions older than 12 hours.

## Safety checklist

- No secrets in `VITE_` variables. Stripe test mode only in simulation.
- Wallets read-only; BTC/SOL read-only; automatic sweeps stay off.
- Manual clearing still requires a real wallet signature outside God Mode.
- Every screen and replay is stamped SIMULATION.
- Kill switch: live-entry god mode status + stop/start via the existing
  `rise_god_mode` RPC; every action logged.
- Exit confirmation: "All simulated state discarded. No real
  signature/payment/clearing occurred."
