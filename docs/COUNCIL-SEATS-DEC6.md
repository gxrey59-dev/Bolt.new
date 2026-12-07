# Council seats added Dec 6, 2026 — Sol Max, Neon 1–4, and what was already there

On Dec 6, 2026 Popeye said: "Implement grok bot specs. Into ever ai" /
"Every", then "And Gemini sol max and 4 neon". This file records what was
actually true, what was added, and what is still unconfirmed. Read it
before renaming or removing any of these seats.

## What was already there (no change needed)

- **Grok** — already seat 7 of 15, realtime / live check, `XAI_API_KEY`,
  API shape `api.x.ai` / `grok-3-mini`. Its spec is
  [docs/GROK-BOT-SPEC.md](./GROK-BOT-SPEC.md). The Dec 6 work gave it a
  written spec; it did not need a new registry entry.
- **Gemini** — already a council seat (Google workspace / multimodal,
  `GEMINI_API_KEY`), plus two sibling seats that already existed:
  Gemini Enterprise (org docs) and AI Studio (prompt workbench). "Gemini"
  needed no new seat. If Popeye meant a *different* Gemini (a new model or
  a new app), say which one and it gets its own seat.

## What was added (15 → 20 seats)

All five are manual paste-and-copy seats (`MANUAL_PASTE`). No keys, no
direct API calls, no spend. They appear in every AI surface automatically
because every surface reads the single registry
(`mcp-server/providers.mjs` → `brainRegistry.generated.ts`): App Brain
panel, in-app Muse, Overseer (via the brain), and the MCP server
(`ask_sol_max`, `ask_neon_1` … `ask_neon_4` are generated from the registry
like every other `ask_*` tool — they return `unlinked` until a key exists,
and these five have no key path at all).

### Sol Max — seat 16 (PROVISIONAL — identity unconfirmed)

- **What Popeye said:** "sol max". Nothing called "Sol Max" appears
  anywhere in the repo, docs, or his AI-app lists before this entry.
- **Best-fit reading used:** Solana / on-chain context — the brain's chain
  scout. Kind `realtime`, council role "Chain check — anything on Solana /
  on-chain that bears on this." Keywords: solana, sol max, on-chain,
  onchain, spl token.
- **What it is NOT confirmed to be:** it could be a Solana tool, a model
  name, an app, or something else entirely. Do not present it as a
  confirmed Solana integration. If Popeye confirms what Sol Max is, rename
  / re-purpose this seat and update this file.
- **Website:** none recorded (unknown identity — never invent a link).

### Neon 1–4 — seats 17–20 (reading: "4 Neon" = four Neon seats)

- **What Popeye said:** "4 neon". Neon is read as Neon, the serverless
  Postgres database (https://neon.tech/) — the only "Neon" with a plausible
  job in this app (the app's data lives in Supabase/Postgres).
- **Ambiguity flagged:** "4" could instead mean a version, a count of
  something else, or one Neon seat. This build takes it literally as four
  seats with distinct database jobs. If he meant one Neon, collapse these
  four into a single Neon seat.
- **The four jobs:**
  - **Neon 1 — Schema** (kind `design`): database schema design — the
    brain's architect. Role: "Schema check — is the data shaped right?"
  - **Neon 2 — Queries** (kind `research`): SQL queries and reads — the
    brain's librarian. Role: "Query check — what would the database say?"
  - **Neon 3 — Migrations** (kind `code`): migrations and writes — the
    brain's scribe. Role: "Migration check — what change would this need,
    and is it safe?"
  - **Neon 4 — Health** (kind `automation`): health, backups, monitoring —
    the brain's watchdog. Role: "Health check — is the database up, backed
    up, and safe?"
- **Keywords** are namespaced per seat (`neon schema`, `neon query`,
  `neon migration`, `neon health`, …) so they don't steal each other's
  routing.
- **Going live later (Popeye's call):** Neon has an API key path, but no
  key exists and none is to be created without his say-so. Until then all
  four are manual: paste the seat prompt into the Neon console / SQL
  editor by hand.

## Final seat count: 24

1 DeepSeek · 2 Claude · 3 ChatGPT · 4 Gemini · 5 Gemini Enterprise ·
6 AI Studio · 7 Grok · 8 Grok Bot · 9 Perplexity · 10 Manus · 11 Copilot ·
12 Microsoft Designer · 13 AnythingLLM · 14 Termux · 15 Runable ·
16 Sol Max · 17 Neon 1 · 18 Neon 2 · 19 Neon 3 · 20 Neon 4 ·
21 Lovable · 22 v0 · 23 Bolt.new · 24 Replit.

## AI app builders — added Dec 6, 2026 (Popeye's stated facts, not re-priced)

All four are manual paste-and-copy seats (`MANUAL_PASTE`). No paid plans,
no sign-ups, no API keys, no spend.

| Seat | Council job | Free tier (Popeye's facts) | Paid (Popeye's facts) |
| --- | --- | --- | --- |
| Lovable | MVP check — can this be a working full-stack MVP, and what's the smallest version? | 30 credits/month | $25/mo |
| v0 | Frontend check — how should this look? Clean, professional, shippable. | 7 messages/day | $20/mo |
| Bolt.new | Prototype check — build the fastest working version of this first. | 1M tokens/mo | $25/mo |
| Replit | Cloud check — run it in the cloud IDE; web or mobile, what breaks? | Starter plan | from ~$18/mo (annual) |

- **Lovable** — best for non-technical full-stack MVPs. Generates
  React/TypeScript with a built-in backend.
- **v0 (Vercel)** — best for clean, professional React/Next.js frontends.
  Deploys to Vercel.
- **Bolt.new** — best for fast prototypes. Uses Bolt Cloud for backend.
  **Bolt.new is already this app's home** — the Pit Lane app itself was
  built here — so it gets the builder/prototyping seat.
- **Replit** — best for a full cloud IDE experience. Supports web and
  mobile.

Tests updated to the new count (they assert the registry length, so a
silent miscount fails the build): `tests/app-brain.test.ts`,
`mcp-server/tests/registry-drift.test.mjs`,
`mcp-server/tests/brain-council.test.mjs`,
`mcp-server/tests/server-stdio.test.mjs`.

## Hard rules (unchanged)

- No paid API keys, no spend, no direct API calls from the new seats.
- No secrets in `VITE_`, no key typed into the browser.
- No real ledger writes, no Stripe writes, no USDC transfers, no wallet
  signing/broadcast, no escrow claim/submit/pay.
- The in-app Muse cost guard still reads $0 spent.
