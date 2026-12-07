# Muse, in the app

Muse cloned into the Pit Lane cockpit — a chat panel that talks like Muse
(short, direct, action-first) and runs on the Neural Savant brain and the
Vault Overseer. It lives next to the App Brain panel, not instead of it.

## Open it

- Click the Muse button in the cockpit (next to App Brain), or open `/#muse`.
- It is a chat panel. No sign-in of its own, no keys, no setup.

## What it can do

- **Answer questions about the app** across all 17 tabs (read-only) — what a
  tab does, what a number means. Live numbers come from the console
  snapshot (`rise_console_snapshot`) when you tap “Check live data”. When the
  snapshot is unreachable, Muse says exactly what's blocking it instead of
  guessing.
- **Explain any tab, row, or ledger entry** from the Overseer 17-tab map.
- **Run simulations in the sandbox** — e.g. “simulate a $100 waterfall at
  2.9%”. Every simulated answer is stamped SIMULATION. Nothing simulated
  ever touches the real ledger.
- **Draft and queue council jobs** — Muse plans which of the 15 minds to ask
  and shows ready-to-paste prompts. The operator pastes them by hand and
  files answers back with `brain_send`. Muse never runs a council itself.
- **Remember what the operator told it** (“remember that …”) — local only,
  in the browser (`muse.memory.v1`). Good/bad feedback on answers feeds the
  same trust loop as `brain_feedback`, so the router trusts the right minds
  more over time.

## Cost guard — hard rule

Popeye (2026-12-06): “Everybody talking altogether back and forth
accumulating my money.” So the clone must NEVER call paid providers or burn
tokens on its own.

- **$0 spent, 0 provider calls made.** The panel shows this guard at the top
  of every session. It is a fact, not a budget: Muse makes no provider calls.
- **No auto fan-out.** Muse never asks all 15 minds at once on its own. It
  shows which minds it *would* ask; the operator runs them.
- **Council stays manual paste-and-copy.** 0 keys exist, 0 providers linked.
- **Quiet mode.** Answers from local memory and app data only — no council,
  no plan, no prompts.

## Never spend. Always acquire and compound acquisition.

Popeye's principle (2026-12-06): the app acquires — revenue, customers,
data, assets — and compounds it. It never spends on its own, never
auto-buys, never auto-pays, never auto-calls paid providers.

- Any acquisition Muse suggests must be $0-cost or explicitly approved by
  Popeye first.
- The panel shows **acquired vs spent**, with spent always $0 unless Popeye
  approved a spend himself. The only way a spend is ever recorded is the
  operator pressing “I approved a spend” and typing the amount — Muse has
  no code path that spends on its own.

## What it can NEVER do (same hard rule as the Overseer)

No real ledger writes, no real Stripe writes, no USDC transfers, no wallet
signing or broadcast, no escrow claim/submit/pay, no automatic sweeps.
Forbidden requests are refused in the chat with a safe alternative
(simulate it, or draft it as a council job).

## How it is built

- `src/features/muse/muse.ts` — pure logic: intent routing, cost guard,
  memory + feedback trust, council queue drafts, waterfall simulation,
  acquired-vs-spent. No React, no network, no provider calls.
  Covered by `src/features/muse/muse.test.ts`.
- `src/features/muse/MusePanel.tsx` — the chat UI. Wires the existing
  brain (`routeBrain` / `planCouncil` from `brainProviders.ts`), the
  Overseer tab map, and the console snapshot read layer. No new brain, no
  direct provider calls, no secrets in `VITE_`, no binary assets.
- `src/features/muse/muse.css` — panel styling.
- Wired into `src/features/master/Master.tsx` next to the App Brain button
  (`#muse` hash, same open/close pattern as `#brain`).

## Merge step

Built on branch `muse-in-app` from main `376b375`. Local only — not pushed.
Once the CI-fix work on main lands and is green, merge `muse-in-app` into
main and deploy the same way as the Overseer (snapshot push via the GitHub
connector, `BASE_PATH=/Bolt.new/` build to `gh-pages`).
