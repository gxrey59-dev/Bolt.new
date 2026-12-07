# Running the Neural Savant with zero API keys

The brain works with no paid keys at all. This is the no-key mode: no
DeepSeek, Claude, ChatGPT, Grok, or Perplexity paid key, no card on file.
Verified with a fully scrubbed environment (`env -i`): the server starts,
all 32 tools list, `brain_status` shows every provider `unlinked`, and all
43 MCP tests pass. Nothing is faked — an unlinked provider says so and hands
you a ready-to-paste prompt instead of inventing an answer.

## What works with 0 keys

- **One brain, one question in.** `brain_think` takes a task and seats all
  15 minds on it — lead, second, third, and the other 12 seats — then
  returns one council plan, one synthesis prompt, and one council id.
  Pure planning, no key needed.
- **Routing + learning.** `brain_route` picks the best mind for a task plus
  a runner-up and a third, with reasons. `brain_feedback` records how a
  mind did, and the router uses that memory next time — the brain gets
  sharper with zero keys, because learning is just filed feedback, not a
  paid call.
- **Ready prompts.** `brain_ask` / `ask_<provider>` / `brain_think` for an
  unlinked provider return `status: "unlinked"`, the provider's `website`
  (where to paste it), and a `ready_prompt` written for that provider's
  job. Paste it into that provider's own app, signed in as usual.
- **The message bus + the memory.** `brain_send`, `brain_broadcast`,
  `brain_inbox`, `brain_feedback`, `brain_memory` are file-based
  (`mcp-server/brain-inbox.jsonl`, `mcp-server/brain-memory.jsonl`) and need
  no key. The inbox is the brain's memory — the council plan, the filed
  answers, and the lessons all live there.
- **App deep links.** `app_switch_tab`, `app_open_console`,
  `app_open_empire` return links to the live site. No key needed.
- **The Neural Savant panel.** The council section, the provider list, the
  learned strip, and the inbox explanation all work with 0 keys.

## The council loop without keys

One task, fifteen minds, no keys:

1. `brain_think` on the task — say it picks Perplexity (research) as lead,
   with DeepSeek second and Claude third, and the other 12 seated with
   their jobs. You get one council id and 15 ready prompts.
2. Open each seat's website and paste its prompt in — Perplexity in the
   browser, DeepSeek in its app, Claude in its app, and so on down the
   list. Copy each answer back.
3. `brain_send` from each provider to the next seat (last seat files to
   `brain`), subject = the council id, body = the answer. The answers are
   now in the inbox, in seat order.
4. `brain_council_status` on the council id shows who has answered, who is
   still waiting, and the next seat to ask. When all 15 have filed, it
   returns the assembled answers.
5. Give the synthesis prompt (from step 1, or from the status call) to the
   lead mind with the filed answers — it synthesizes them into **one final
   answer**. That is the brain thinking as one mind.

The browser is the relay: it is already signed in to ChatGPT, Claude,
Gemini, and the rest with Google, so the paste-and-copy steps run there.
The inbox is the shared memory, so no answer is lost between minds.

## Learning without keys

After a council finishes, file feedback for the minds that did the work:

- `brain_feedback` {council_id, provider: "perplexity", task, outcome:
  "good", note: "great sources"} — the brain trusts Perplexity more for
  research next time.
- `brain_feedback` {council_id, provider: "deepseek", task, outcome:
  "bad", note: "sloppy proof"} — the brain trusts DeepSeek less for
  reasoning next time.

`brain_memory` reads it back: trust per provider per job kind, recent
councils, lessons. The panel's "What the brain learned" strip shows the
same thing (regenerate the snapshot with
`node mcp-server/sync-providers.mjs`). No key changes any of this — the
learning loop is file-based by design.

## What is manual or degraded without keys

- **Live answers** — manual. Every answer means a paste into a web app
  and a copy back, per unlinked seat. A browser task can do the
  paste-and-copy for the signed-in apps; the user can do it too. Fifteen
  seats means fifteen paste-and-copy trips per council — that is the honest
  cost of zero keys, and the council plan exists to make it a checklist
  instead of a mess.
- **App live data** — `app_snapshot`, `app_pause_all`, `app_resume_all`
  need Supabase credentials (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `PITLANE_OPERATOR_JWT`). That is separate from provider keys: without
  them the tools return `unlinked` and no fake data. The cockpit's own
  Pause All button still works in the app itself — the MCP server is
  not its only path.
- **Speed** — a keyed provider answers in seconds; the no-key loop
  takes as long as the paste-and-copy round trip.

## The 6 app-only providers

Gemini Enterprise, Grok Bot, Copilot, Microsoft Designer, Termux, and
Runable have no public chat API, so no key will ever link them. Routing,
council seats, plus ready prompts IS their full mode, keyed or not. They
lose nothing in the no-key mode — they sit in every council like everyone
else.

## The one free key (no card)

If one key is ever made, make it Gemini: one free key from
https://aistudio.google.com/app/apikey (Google sign-in, no card, free
tier) links **two** minds at once — Gemini and AI Studio — and turns
`ask_gemini` and `ask_ai_studio` live. Those two seats then answer inside
`brain_think` with no paste-and-copy, and the other 13 seats keep the relay.
Everything else stays exactly as above.

## The free local option (later, optional)

AnythingLLM runs on this machine with Ollama (both free, no card, no
cloud). Install it, generate its local API key inside the app, set
`ANYTHINGLLM_URL`, `ANYTHINGLLM_API_KEY`, and
`ANYTHINGLLM_WORKSPACE_SLUG`, and the private-docs mind answers live
without anything leaving the machine. Private docs and lyrics never go
to an outside provider either way.
