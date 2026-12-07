# Neural Savant — RISE Pit Lane App Brain MCP Server

One badass brain, twenty-four minds. This MCP server links all 24 AI apps from
the phone's Ai Chat folder into a single council that remembers, learns, and
answers as one mind — and lets that mind control the Bolt.new RISE Pit Lane
cockpit. Zero dependencies — Node builtins only, Node 24.

One brain means three things here, and they are all real:

- **One entry point.** `brain_think` takes one task and returns one council
  plan (all 24 seats), one synthesis prompt, and one council id. The 15
  `ask_<provider>` tools are plumbing underneath, not the story.
- **One memory.** The inbox (`brain-inbox.jsonl`) plus the learning file
  (`brain-memory.jsonl`) is the single store. The council plan is filed
  there, answers are filed there, and feedback is filed there. Nothing else
  remembers anything.
- **One registry, one router.** `providers.mjs` is the single source of
  truth for the 24 providers, their keywords, their job kinds, and their
  council seats. The App Brain panel's registry is generated from it
  (`node mcp-server/sync-providers.mjs`); a drift test fails the build if
  the two ever disagree again. Both routers score providers with the same
  rule (longest keyword first, multi-word keywords count double, ties break
  by registry order, fallback ChatGPT / Claude / Perplexity).

## Run it

> **No keys?** The brain runs with zero API keys — routing, council plans,
> ready prompts, the message bus, memory, and app deep links all work
> unlinked. See [NO_KEYS.md](NO_KEYS.md) for the no-key mode and the
> council loop without keys.

```bash
node server.mjs
```

That is the whole install. There is nothing to `npm install`. The server
speaks MCP JSON-RPC 2.0 over stdio, protocol version `2024-11-05`, as
`neural-savant` 0.1.0.

## MCP client config

Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`
on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows) or VS Code
(`.vscode/mcp.json`, `"servers"` key instead of `"mcpServers"`):

```json
{
  "mcpServers": {
    "neural-savant": {
      "command": "node",
      "args": ["/tmp/bolt-new/mcp-server/server.mjs"],
      "env": {
        "DEEPSEEK_API_KEY": "",
        "ANTHROPIC_API_KEY": "",
        "OPENAI_API_KEY": "",
        "GEMINI_API_KEY": "",
        "XAI_API_KEY": "",
        "PERPLEXITY_API_KEY": "",
        "MANUS_API_KEY": "",
        "ANYTHINGLLM_API_KEY": "",
        "ANYTHINGLLM_URL": "http://localhost:3001",
        "ANYTHINGLLM_WORKSPACE_SLUG": "",
        "SUPABASE_URL": "https://bydbweyercozwdxcbase.supabase.co",
        "SUPABASE_ANON_KEY": "",
        "PITLANE_OPERATOR_JWT": ""
      }
    }
  }
}
```

Fill in keys with real values in your own config — never commit the filled-in
file, and never paste a key in chat. The secure credential flow is the right
way to hand a key over. Keys are read from the environment only; nothing in
this folder stores one. Restart the MCP client after editing the config.

##   The 24 providers — one job each, and how each one connects

| Provider | Job in the brain | Path to live |
| --- | --- | --- |
| DeepSeek | Deep reasoning, math, code review | `DEEPSEEK_API_KEY` — https://platform.deepseek.com/api_keys (paid, prepaid) |
| Claude | Long-form writing, lyrics, careful analysis | `ANTHROPIC_API_KEY` — https://platform.claude.com/settings/keys (paid, prepaid) |
| ChatGPT | Generalist fallback, image briefs | `OPENAI_API_KEY` — https://platform.openai.com/api-keys (paid, prepaid) |
| Gemini | Google workspace + multimodal | `GEMINI_API_KEY` — https://aistudio.google.com/app/apikey (FREE, no card — the one free key) |
| Gemini Enterprise | Enterprise / org docs context | No single API key — Google Cloud / Vertex AI; use in its own app, browser relay |
| AI Studio | Gemini prototyping, prompt tuning | Same free `GEMINI_API_KEY` as Gemini |
| Grok | Real-time X/news, unfiltered first take | `XAI_API_KEY` — https://console.x.ai/ (paid, prepaid) |
| Grok Bot | Quick conversational replies | No public chat API — use inside X, browser relay |
| Perplexity | Web research with citations | `PERPLEXITY_API_KEY` — https://console.perplexity.ai (paid, prepaid; Agent API `POST /v1/agent`, effort `fast` — Sonar Chat Completions retired Sep 27, 2026) |
| Manus | Autonomous multi-step tasks | `MANUS_API_KEY` — Manus app → API Integration settings (credit-based; new accounts may start with free credits) |
| Copilot | In-editor code completion | No public chat API — VS Code / GitHub Copilot subscription |
| Microsoft Designer | Visual design / social art briefs | No public chat API — https://designer.microsoft.com/ (free with a Microsoft account) |
| AnythingLLM | Private local RAG over your docs/lyrics | `ANYTHINGLLM_API_KEY` + `ANYTHINGLLM_URL` + `ANYTHINGLLM_WORKSPACE_SLUG` — free, self-hosted; the key is made inside the local app |
| Termux | On-device Android terminal | No cloud API — runs on the phone itself; the server hands it the exact command |
| Runable | Sandbox code execution + verification | No public API/docs found — check the Runable app's Settings / API |

`brain_status` reports all of this live. Right now, with no keys set, all 24
are `unlinked` — that is expected, not a bug. A provider only answers live
once its key is set; until then `brain_ask` / `brain_think` return `unlinked`
plus a ready-to-paste prompt for that app's website. It never pretends an
answer came from a provider that wasn't called.

AnythingLLM is the privacy rule: questions routed to it are answered only
from your own local documents. Private docs and lyrics are never sent to any
outside provider by this server.

## How the brain thinks — one task in, one answer out

`brain_think` {task} is the entry point. Behind one call it:

1. Routes the task (same scoring as `brain_route`) and seats **all 24**
   providers on it: the top 3 by score lead (Lead, Second, Third) and the
   other 12 each get a real seat from their purpose — fact-checker,
   logic check, visual, memory check, code check, doer, and the rest.
   Nobody sits out.
2. Calls each seat: a keyed mind answers live (only Gemini / AI Studio can
   be keyed for free); an unlinked mind returns its ready prompt + website,
   never invented text.
3. Files the council plan to the inbox (from `brain`, subject = council id)
   so `brain_council_status` can track it later.
4. Returns one council id, the 15-seat plan, and **one synthesis prompt**
   for the lead mind: "here are the other minds' answers, synthesize them
   into one answer."

`brain_council` {task, minds?} plans the same council without calling
anyone — the plan plus the filing instructions. `brain_council_status`
{council_id} reads the inbox and reports progress toward the one final
answer: per-seat answered / waiting, the filed answers in seat order, the
next seat to ask, and the synthesis prompt; when all 24 have filed, the
assembled answers come back as the material for the final answer.

Answers flow back with `brain_send` {from, to, subject: council_id, body} —
each seat files its answer to the next seat (last seat files to `brain`).
The browser is the relay for unlinked minds: paste the seat's prompt into
its web app (signed in with Google, as usual), copy the answer back, file
it. See [NO_KEYS.md](NO_KEYS.md).

## How the brain learns — the neural savant

`brain_feedback` {council_id, provider, task, outcome: "good" | "bad",
note?} records how a mind did on a job kind (research, reasoning, design,
writing, private, code, realtime, automation, general). It appends to
`brain-memory.jsonl` — append-only, like the inbox, and the brain's only
other store.

`brain_memory` {provider?} reads it back: per-provider trust per job kind
(good / bad / net / boost), recent councils, and lessons.

The router **uses** the memory. When a provider has a net trust score for
the task's job kind, its routing score rises or falls by that net, clamped
to ±3. A good outcome measurably raises that mind's rank for the same kind
of task next time; a bad one lowers it. Routing stays deterministic and
testable: the same task + the same memory always routes the same way.

The App Brain panel shows what it learned — most-trusted mind per job and
recent lessons — from a snapshot regenerated by
`node mcp-server/sync-providers.mjs`.

## How the brain routes

`brain_route` scores the task against each provider's keywords and returns
the best provider, a runner-up, a third, the job kind, and its reasons.
Examples (all covered by tests in `tests/brain-router.test.mjs`):

- "prove the math and review the code" → **DeepSeek**
- "research the best graffiti supply drop this week" → **Perplexity**
- "write new lyrics" → **Claude**
- "design a poster for the RISE drop" → **Microsoft Designer**
- "what did I write in my lyrics about…" → **AnythingLLM**
- "what's happening on X right now" → **Grok**
- "do the whole research report end to end" → **Manus**
- "run this code in a sandbox and verify it" → **Runable**
- nothing matches → **ChatGPT** (generalist fallback)

## How providers talk to each other

`brain_send` / `brain_broadcast` / `brain_inbox` are the message bus.
Messages are appended to `brain-inbox.jsonl` (append-only — never deleted),
with `from`, `to`, `subject`, `body`, `ts`. `brain_inbox` lists messages for
one provider, including broadcasts. Valid senders: the 24 providers, `app`,
`brain`, `user`.

## One data-read path for the tabs

The cockpit tabs used to read the same tables directly from many components
(factions in 6 places, paper_trades in 5, audit_log in 5), so the tabs could
disagree. `src/lib/consoleData.ts` is the single layer now: every tab reads
through `readConsoleSnapshot`, which calls only
`supabase.rpc("rise_console_snapshot")` and returns `{ok:false, reason}` on
error — never fake data. Pure selectors (`selectFactions`,
`selectPaperTrades`, `selectAuditLog`) read from the snapshot. That file
creates the layer; migrating the tabs onto it, one at a time, is follow-up
work. Note: the snapshot today returns only `ownerWallet, lanes, agents,
alerts, recordedJobs, asOf` — no factions / paper_trades / audit_log keys —
so those selectors return `[]` until the RPC is extended.

## App control — safety rules

The server controls the Pit Lane cockpit through the app's own Supabase RPCs
(`rise_console_snapshot`, `rise_console_control`), exactly as
`src/features/master/store.ts` does. The live site is
https://gxrey59-dev.github.io/Bolt.new/.

- `app_snapshot` needs `SUPABASE_ANON_KEY` + `PITLANE_OPERATOR_JWT`. Without
  them it returns `unlinked` — no fake snapshot, no request.
- `app_pause_all` / `app_resume_all` REQUIRE `{"confirm": true}`. Without it
  the call is refused with "confirmation required — no action taken" and **no
  HTTP request is made**. This is the emergency stop; it is never fired
  silently, and it is never fired by a provider on its own. The panel never
  calls control directly — it renders the cockpit's own confirm-gated button.
- `app_switch_tab` only accepts the 17 tabs read from
  `src/features/master/deckSections.ts` at runtime (with a hardcoded
  fallback if the file cannot be read). It returns a deep link
  (`…/#deck-<tab>`); the server has no browser and does not click.
- `app_open_console` / `app_open_empire` return the `#console` / `#empire`
  deep links.
- Nothing here places trades, moves funds, or changes wallet limits.

**Live vs paper is an open question, not a setting.** The repo holds both
live-trading config and paper-trading tables, and the scanner's live mode is
unverified (a Claude Phase 0 audit claims it trades LIVE every 30 seconds —
that needs Supabase access to check). The brain never assumes a trading
mode: trading tasks get the live-vs-paper question attached, and nothing
here picks a mode silently.

## Tools (32)

24 × `ask_<provider>` (one per provider, plumbing underneath), plus
`brain_route`, `brain_ask`, `brain_think`, `brain_council`,
`brain_council_status`, `brain_feedback`, `brain_memory`, `brain_send`,
`brain_broadcast`, `brain_inbox`, `brain_status`, `app_snapshot`,
`app_pause_all`, `app_resume_all`, `app_switch_tab`, `app_open_console`,
`app_open_empire`.

## Resources

- `brain://providers` — the full provider registry
- `brain://inbox` — the message log
- `brain://memory` — what the brain learned (trust, councils, lessons)
- `brain://status` — live link status
- `app://links` — console, Empire OS, and all 17 tab deep links

## Files

| File | What it is |
| --- | --- |
| `server.mjs` | MCP JSON-RPC over stdio: initialize, ping, tools/list, tools/call, resources/list, resources/read |
| `providers.mjs` | The 24-provider registry: purpose, strengths, keywords, API shape, link steps — plus the shared routing tables, job kinds, and council seats. Single source of truth. |
| `brain.mjs` | Router (shared rule + trust boosts), council planning, live provider calls (30s timeout), message bus, memory, link status |
| `app.mjs` | Pit Lane control via Supabase RPCs, fail-closed, confirm-gated; deck tabs read from deckSections.ts at runtime |
| `sync-providers.mjs` | Regenerates the UI registry (`src/features/master/brainRegistry.generated.ts`) + the learning snapshot from this folder |
| `drive.mjs` | Manual verification driver — runs the server over stdio and prints real responses |
| `tests/*.test.mjs` | `node:test` suites, no dependencies |
| `brain-inbox.jsonl` | Created on first `brain_send` / `brain_broadcast` / `brain_think`; append-only |
| `brain-memory.jsonl` | Created on first `brain_feedback`; append-only |

## Tests

```bash
node --test tests/*.test.mjs
```

43 tests, all passing: router picks the right provider for reasoning /
research / design / private-docs tasks; council seats all 24 exactly once
with distinct lead/second/third; unlinked minds yield ready prompts, never
live text; a keyed Gemini (mocked) answers live inside `brain_think`;
council status tracks filed answers and the next step; feedback measurably
moves future routing and memory persists; bus send-then-inbox;
`app_pause_all` without confirm refuses and makes no request;
`app_switch_tab` rejects a bad tab and accepts all 17; the generated UI
registry matches this registry; `tools/list` has all 32 tools; initialize
handshake over stdio. The App Brain UI has its own 26 tests
(`tests/app-brain.test.ts`, `tests/pit-console-controller.test.ts`,
`tests/console-data.test.ts`); the full repo check is `npm run check`
(typecheck + lint + test + build).

Verify the live server the same way the build was checked:

```bash
node drive.mjs
```

## Known limits (honest)

- Manus `brain_ask` is implemented per the Manus v2 API docs
  (`task.create` + polling `task.listMessages`, `open.manus.im/docs`) but has
  not been verified against a live key — no key was available at build time.
  If Manus is still working after 25s it returns `pending` with the task id.
- Grok Bot, Copilot, Microsoft Designer, Termux, Gemini Enterprise and
  Runable have no public chat API this server can call. They still have a job
  in the brain (routing + ready-to-paste prompts + council seats), but their
  answers come from their own apps, not through this server.
- The MCP server does not deploy the app and does not push to GitHub. It only
  controls the already-deployed Pit Lane through its Supabase RPCs.
- The 11-division Vault plan from the ChatGPT history has no schema: the 14
  `vault_*` tables do not exist in `supabase/migrations/`. Nothing in this
  server assumes they exist.
- Not on main, not in this repo: the read-only exchange-intake branch and
  the RISE Immortal OS artifact / `stage2-god-mutant` branch. The bridge
  does not assume either exists.
- The Oracle and Empire OS do not read this brain's memory yet. The inbox +
  `brain-memory.jsonl` is the single store, and the App Brain panel reads it
  through the generated snapshot — wiring Oracle and Empire OS to the same
  store is the next step, not a done one.
- Rebuilt Dec 6, 2026 after the local working tree was lost: `app.mjs` and
  two test files were reconstructed from their known contracts (verified by
  the 43 tests + the live stdio smoke), not restored byte-identical.
