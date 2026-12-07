# Grok Bot Spec — Grok (xAI) in the Neural Savant council

Grok is seat 7 of the 20-seat Neural Savant council. This spec is the
operator's handbook for the Grok seats: what they are, what they are good
at, how to use them by hand, and what they must never do.

## The two Grok seats (do not confuse them)

| Seat | id | Job | API? |
| --- | --- | --- | --- |
| Grok | `grok` | Live check — anything happening right now that changes the answer. The brain's live wire: real-time X/news and the unfiltered first take. | Yes — xAI chat completions, model `grok-3-mini`, env `XAI_API_KEY`. **No key exists. Unlinked until Popeye sets one.** |
| Grok Bot | `grok_bot` | Quick take — the fast second opinion, in a sentence or two. Short replies and simple automation inside X. | No — no public chat API found. App-only, inside X / the bot's own chat. |

Grok was already in the council before Dec 6, 2026 — it was never missing
from the registry. What was missing was this spec and a clear statement of
its job. Nothing about Grok's registry entry changed on Dec 6 except the
council growing around it (15 → 20 seats).

## What Grok is good at

- What's happening right now — breaking news, trending topics, live X context.
- The blunt first take — an unfiltered read before the careful minds weigh in.
- "What happened today / this week on X" questions the other minds can't
  answer from training data alone.

## What Grok is NOT for

- Long-form writing or lyrics — that's Claude.
- Sourced research — that's Perplexity (Grok is fast, not cited).
- Math, logic, code review — that's DeepSeek.
- Anything involving money movement — no seat touches money, ever.

## Council role

When Grok is not one of the top-3 leads, its seat job is:

> Live check — anything happening right now that changes the answer.

Its kind is `realtime`. Router keywords: news, trending, twitter, x.com,
breaking, now, today, live, unfiltered, hot take, what happened, realtime,
real-time, viral, happening now.

## How to use Grok by hand (today — no key, $0)

1. Plan a council in the App Brain panel (or ask in-app Muse to queue one).
2. Copy Grok's seat prompt.
3. Paste it into Grok at https://x.com/i/grok (or the X app).
4. File the answer back through the inbox (`brain_send`, subject = council id).
5. The lead synthesizes it into the one final answer.

## Going live later (Popeye's call, not automatic)

- xAI's free tier: xAI offers free API credits for new accounts at
  https://console.x.ai/ — **this is noted as an option only**. Do not sign
  up, do not create an account, do not set a key without Popeye saying so.
- If he ever sets `XAI_API_KEY` in the MCP server environment, Grok goes
  live through `brain_ask` / `ask_grok` like any other linked provider, and
  the panel will show it linked. Until then it stays honestly "Not linked yet".
- Grok Bot can never go live this way — it has no public API. It stays
  app-only forever.

## Copy-ready prompts

**Live check (council seat, any task):**
> Council task: "[task]". Your seat: Live check — anything happening right
> now that changes the answer. Give only your part, briefly, so the lead
> can synthesize it into one answer.

**Standalone — what's happening now:**
> What's happening right now on X about [topic]? Give me the blunt first
> take: what's new, what's trending, what's noise.

**Standalone — breaking news:**
> Breaking news check: [topic]. What's the latest, and what do people on X
> actually think about it — not the press-release version.

**Quick take (Grok Bot seat):**
> Council task: "[task]". Your seat: Quick take — the fast second opinion,
> in a sentence or two.

## Hard rules (same as every seat)

- No real ledger writes, no Stripe writes, no USDC transfers, no wallet
  signing/broadcast, no escrow claim/submit/pay.
- No paid API key, no spend, no card on file. The cost guard reads $0.
- No secrets in `VITE_` and no key typed into the browser.
- Grok never answers for another mind. If an answer is missing, the lead
  says so instead of guessing it.
