// Provider registry for the RISE Pit Lane app brain.
// One entry per AI app in the user's Ai Chat folder (24 seats as of Dec 6,
// 2026 — the original 15 unique apps plus Grok Bot's sibling seat, Sol Max,
// Neon 1–4, and the four AI app builders Lovable, v0, Bolt.new, Replit).
// Each provider has ONE distinct purpose; the router in brain.mjs picks by
// keyword, never by vibe.
// No API keys live here. Keys come from environment variables only.
// `api: null` means the provider has no public chat API this server can call:
// brain_ask then returns `unlinked` with the exact step to use the app itself.
export const PROVIDERS = [
  {
    id: "deepseek",
    name: "DeepSeek",
    purpose: "Deep reasoning, math, and code review — the brain's careful thinker.",
    strengths: ["step-by-step reasoning", "math and logic", "code review and debugging", "algorithms"],
    best_for: ["prove it / work it out", "review this code", "hard logic problems"],
    keywords: ["reason", "reasoning", "math", "calculate", "prove", "proof", "logic", "debug", "review code", "code review", "algorithm", "puzzle", "step by step", "think through", "tradeoff", "trade-off", "compare options"],
    api: {
      kind: "openai",
      url: "https://api.deepseek.com/chat/completions",
      model: "deepseek-chat",
      env: "DEEPSEEK_API_KEY",
    },
    link: {
      method: "api_key",
      env: "DEEPSEEK_API_KEY",
      docs_url: "https://api-docs.deepseek.com/",
      signup_url: "https://platform.deepseek.com/api_keys",
      steps: ["Open https://platform.deepseek.com/api_keys", "Create an API key", "Set DEEPSEEK_API_KEY in the server environment"],
    },
    website: "https://chat.deepseek.com/",
  },
  {
    id: "claude",
    name: "Claude",
    purpose: "Long-form writing, lyrics, and careful code and analysis — the brain's writer.",
    strengths: ["long-form writing", "lyrics and verse", "careful analysis", "large-document reasoning", "refactoring"],
    best_for: ["write lyrics", "draft a long post or essay", "rewrite this carefully", "analyse a long doc"],
    keywords: ["lyric", "lyrics", "song", "verse", "poem", "write", "writing", "essay", "story", "draft", "long-form", "careful", "refactor", "rewrite", "explain in depth", "analyse", "analyze"],
    api: {
      kind: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      model: "claude-sonnet-4-5",
      env: "ANTHROPIC_API_KEY",
    },
    link: {
      method: "api_key",
      env: "ANTHROPIC_API_KEY",
      docs_url: "https://docs.anthropic.com/",
      signup_url: "https://platform.claude.com/settings/keys",
      steps: ["Open https://platform.claude.com/settings/keys", "Create an API key", "Set ANTHROPIC_API_KEY in the server environment"],
    },
    website: "https://claude.ai/",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    purpose: "Generalist fallback and image briefs — the brain's all-rounder.",
    strengths: ["general knowledge", "quick explanations", "brainstorming", "image generation briefs", "summaries"],
    best_for: ["general questions", "brainstorm ideas", "brief an image", "summarise this"],
    keywords: ["general", "quick question", "explain simply", "image", "picture", "brainstorm", "idea", "ideas", "summarise", "summarize", "summary", "what is", "help me", "chat"],
    api: {
      kind: "openai",
      url: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o-mini",
      env: "OPENAI_API_KEY",
    },
    link: {
      method: "api_key",
      env: "OPENAI_API_KEY",
      docs_url: "https://platform.openai.com/docs/",
      signup_url: "https://platform.openai.com/api-keys",
      steps: ["Open https://platform.openai.com/api-keys", "Create an API key", "Set OPENAI_API_KEY in the server environment"],
    },
    website: "https://chatgpt.com/",
  },
  {
    id: "gemini",
    name: "Gemini",
    purpose: "Google workspace and multimodal understanding — the brain's Google hand.",
    strengths: ["Gmail / Drive / Docs context", "photos and video understanding", "translation", "Google Workspace"],
    best_for: ["understand this photo/video", "work across my Google docs", "translate this"],
    keywords: ["google", "gmail", "drive", "google docs", "sheets", "calendar", "photo", "video", "multimodal", "translate", "workspace", "understand this image"],
    api: {
      kind: "google",
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
      model: "gemini-2.0-flash",
      env: "GEMINI_API_KEY",
    },
    link: {
      method: "api_key",
      env: "GEMINI_API_KEY",
      docs_url: "https://ai.google.dev/gemini-api/docs",
      signup_url: "https://aistudio.google.com/app/apikey",
      steps: ["Open https://aistudio.google.com/app/apikey", "Create an API key", "Set GEMINI_API_KEY in the server environment"],
    },
    website: "https://gemini.google.com/",
  },
  {
    id: "gemini_enterprise",
    name: "Gemini Enterprise",
    purpose: "Enterprise workspace and org docs context — the brain's company hand. Separate from consumer Gemini: it answers from org data, not personal chats.",
    strengths: ["org-wide docs search", "meeting notes and internal knowledge", "enterprise compliance context"],
    best_for: ["search internal docs", "what did the team decide", "company policy questions"],
    keywords: ["enterprise", "company", "team", "org", "internal docs", "meeting notes", "corporate", "policy", "organisation", "organization", "workspace admin"],
    api: null,
    link: {
      method: "app_only",
      env: null,
      docs_url: "https://cloud.google.com/gemini",
      signup_url: "https://cloud.google.com/gemini",
      steps: ["Gemini Enterprise has no single API key — it runs through Google Cloud / Vertex AI with a service account", "Ask in the Gemini Enterprise app, or set up Vertex AI credentials separately; this server does not take GCP service-account keys"],
    },
    website: "https://cloud.google.com/gemini",
  },
  {
    id: "ai_studio",
    name: "AI Studio",
    purpose: "Gemini prototyping and prompt tuning — the brain's workbench.",
    strengths: ["prompt prototyping", "model comparison", "tuning prompts before they go live", "structured output tests"],
    best_for: ["test this prompt", "prototype a Gemini call", "tune this prompt", "compare models"],
    keywords: ["prototype", "prompt tuning", "tune", "tuning", "test prompt", "experiment", "compare models", "ai studio", "playground", "try this prompt"],
    api: {
      kind: "google",
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
      model: "gemini-2.0-flash",
      env: "GEMINI_API_KEY",
    },
    link: {
      method: "api_key",
      env: "GEMINI_API_KEY",
      docs_url: "https://ai.google.dev/gemini-api/docs",
      signup_url: "https://aistudio.google.com/app/apikey",
      steps: ["Same key as Gemini: open https://aistudio.google.com/app/apikey", "Create an API key", "Set GEMINI_API_KEY in the server environment"],
    },
    website: "https://aistudio.google.com/",
  },
  {
    id: "grok",
    name: "Grok",
    purpose: "Real-time X/news and the unfiltered first take — the brain's live wire.",
    strengths: ["live X / Twitter context", "breaking news", "trending topics", "blunt first takes"],
    best_for: ["what's happening now", "what's trending on X", "breaking news take"],
    keywords: ["news", "trending", "twitter", "x.com", "breaking", "now", "today", "live", "unfiltered", "hot take", "what happened", "realtime", "real-time", "viral", "happening now"],
    api: {
      kind: "openai",
      url: "https://api.x.ai/v1/chat/completions",
      model: "grok-3-mini",
      env: "XAI_API_KEY",
    },
    link: {
      method: "api_key",
      env: "XAI_API_KEY",
      docs_url: "https://docs.x.ai/",
      signup_url: "https://console.x.ai/",
      steps: ["Open https://console.x.ai/", "Create an API key", "Set XAI_API_KEY in the server environment"],
    },
    website: "https://x.com/i/grok",
  },
  {
    id: "grok_bot",
    name: "Grok Bot",
    purpose: "Quick conversational replies and simple automation — the brain's fast talker.",
    strengths: ["short fast replies", "replying in chats", "simple automated responses"],
    best_for: ["quick reply to this", "auto-reply", "short answer in a chat"],
    keywords: ["quick reply", "reply to", "auto reply", "auto-reply", "bot", "automate", "short answer", "fast chat", "message back"],
    api: null,
    link: {
      method: "app_only",
      env: null,
      docs_url: null,
      signup_url: null,
      steps: ["Grok Bot has no public chat API found — use it inside X / the bot's own chat", "For API access use Grok (xAI) instead, with XAI_API_KEY"],
    },
    website: "https://x.com/i/grok",
  },
  {
    id: "perplexity",
    name: "Perplexity",
    purpose: "Web research with citations — the brain's researcher.",
    strengths: ["live web search", "answers with sources", "comparisons and reviews", "current prices and drops"],
    best_for: ["research this", "find sources", "best X this week", "compare prices"],
    keywords: ["research", "search", "cite", "citation", "source", "sources", "find", "best", "review", "compare prices", "latest", "look up", "this week", "on the web", "what's the best"],
    api: {
      // Sonar Chat Completions retired Sep 27, 2026 — Perplexity now answers
      // through the Agent API (POST /v1/agent). Old Sonar model "sonar" maps
      // to effort level "fast" (see docs.perplexity.ai migration guide).
      kind: "perplexity-agent",
      url: "https://api.perplexity.ai/v1/agent",
      effort: "fast",
      env: "PERPLEXITY_API_KEY",
    },
    link: {
      method: "api_key",
      env: "PERPLEXITY_API_KEY",
      docs_url: "https://docs.perplexity.ai/",
      signup_url: "https://console.perplexity.ai",
      steps: ["Open https://console.perplexity.ai", "Create an API key", "Set PERPLEXITY_API_KEY in the server environment"],
    },
    website: "https://www.perplexity.ai/",
  },
  {
    id: "manus",
    name: "Manus",
    purpose: "Autonomous multi-step tasks that end in a deliverable — the brain's doer.",
    strengths: ["multi-step autonomous work", "web research reports", "building files and deliverables", "task tracking"],
    best_for: ["do the whole task", "research and write the report", "build this for me end to end"],
    keywords: ["do it all", "autonomous", "end to end", "end-to-end", "full task", "research report", "multi-step", "handle everything", "delegate", "complete task", "run the whole", "build me", "do the whole"],
    api: {
      kind: "manus",
      url: "https://api.manus.ai/v2/task.create",
      model: "manus-1.6",
      env: "MANUS_API_KEY",
    },
    link: {
      method: "api_key",
      env: "MANUS_API_KEY",
      docs_url: "https://open.manus.im/docs",
      signup_url: "https://manus.im/app?show_settings=integrations&app_name=api",
      steps: ["Open the Manus web app → API Integration settings", "Create an API key (shown once)", "Set MANUS_API_KEY in the server environment"],
    },
    website: "https://manus.im/",
  },
  {
    id: "copilot",
    name: "Copilot",
    purpose: "In-editor code completion — the brain's pair programmer.",
    strengths: ["code completion inside the editor", "snippets and boilerplate", "inline suggestions"],
    best_for: ["complete this function in my editor", "suggest the next lines", "boilerplate code"],
    keywords: ["autocomplete", "complete code", "in editor", "vscode", "ide", "suggest code", "snippet", "boilerplate", "inline code", "finish this function"],
    api: null,
    link: {
      method: "app_only",
      env: null,
      docs_url: "https://docs.github.com/en/copilot",
      signup_url: "https://github.com/settings/copilot",
      steps: ["Copilot has no public chat API — it works inside VS Code / your editor with a GitHub Copilot subscription", "Open https://github.com/settings/copilot to check the subscription; use it from the editor, not from this server"],
    },
    website: "https://github.com/features/copilot",
  },
  {
    id: "microsoft_designer",
    name: "Microsoft Designer",
    purpose: "Visual design and social art briefs — the brain's art desk.",
    strengths: ["posters and flyers", "social posts and thumbnails", "brand visuals", "design briefs"],
    best_for: ["design a poster", "make a social post visual", "thumbnail / banner / logo brief"],
    keywords: ["design", "poster", "flyer", "social post", "art", "graphic", "thumbnail", "banner", "logo", "cover", "visual", "instagram post", "sticker"],
    api: null,
    link: {
      method: "app_only",
      env: null,
      docs_url: "https://designer.microsoft.com/",
      signup_url: "https://designer.microsoft.com/",
      steps: ["Microsoft Designer has no public chat API — use it at https://designer.microsoft.com/ with a Microsoft account", "This server returns a ready-to-paste design brief for it"],
    },
    website: "https://designer.microsoft.com/",
  },
  {
    id: "anythingllm",
    name: "AnythingLLM",
    purpose: "Private local RAG over his own docs and lyrics — the brain's memory. Private docs are never sent to any outside provider.",
    strengths: ["searches only your own documents", "lyrics and notes Q&A", "runs locally", "no private data leaves the machine"],
    best_for: ["what did I write about X", "search my lyrics / notes", "answer from my docs only"],
    keywords: ["my docs", "my lyrics", "my notes", "private", "local", "my files", "search my", "what did i write", "my work", "personal", "knowledge base", "from my docs"],
    api: {
      kind: "anythingllm",
      url: null, // built from ANYTHINGLLM_URL + workspace slug at call time
      model: null,
      env: "ANYTHINGLLM_API_KEY",
    },
    link: {
      method: "api_key",
      env: "ANYTHINGLLM_API_KEY",
      docs_url: "https://docs.anythingllm.com/",
      signup_url: "https://docs.anythingllm.com/",
      steps: ["Open AnythingLLM → Settings → API Keys and create a key", "Set ANYTHINGLLM_API_KEY, ANYTHINGLLM_URL (default http://localhost:3001) and ANYTHINGLLM_WORKSPACE_SLUG in the server environment"],
    },
    website: "http://localhost:3001/",
  },
  {
    id: "termux",
    name: "Termux",
    purpose: "On-device Android terminal execution — the brain's hands on the phone.",
    strengths: ["runs commands on the phone itself", "local files and tools", "no cloud round-trip"],
    best_for: ["run this on my phone", "check files on the device", "local terminal command"],
    keywords: ["termux", "android", "phone", "terminal", "shell", "run on my phone", "device", "local command", "on-device", "on my device"],
    api: null,
    link: {
      method: "local",
      env: null,
      docs_url: "https://termux.dev/",
      signup_url: null,
      steps: ["Termux runs on the Android phone itself — there is no cloud API key", "Use the Termux app on the phone to run the command this server hands you; this server returns the exact command to paste"],
    },
    website: "https://termux.dev/",
  },
  {
    id: "runable",
    name: "Runable",
    purpose: "Run code and agents in a sandbox and verify the result — the brain's proving ground.",
    strengths: ["sandboxed code execution", "verifying agent output by running it", "isolated runs"],
    best_for: ["run this code and check it works", "verify the agent's output", "execute this script safely"],
    keywords: ["run code", "sandbox", "execute", "verify", "test code", "run this", "check output", "execute script", "run agent", "run it"],
    api: null,
    link: {
      method: "app_only",
      env: null,
      docs_url: null,
      signup_url: null,
      steps: ["No public Runable API or docs URL was found from the public web — open the Runable app on the phone, check Settings / API for a key, and add it here if one exists", "Until then this server returns a ready-to-paste run request for the Runable app"],
    },
    website: null,
  },
  {
    // Added Dec 6, 2026 on Popeye's word ("Sol Max"). Identity UNCONFIRMED:
    // no "Sol Max" appears anywhere in the repo, docs, or his AI-app lists
    // before this entry. Best-fit reading: Solana / on-chain context, the
    // chain scout. If he meant something else, rename/repurpose this seat —
    // do not silently treat it as confirmed. Manual paste-and-copy only.
    id: "sol_max",
    name: "Sol Max",
    purpose: "Solana / on-chain context — the brain's chain scout. Identity unconfirmed (Popeye's wording, Dec 6); treat as provisional until he confirms what Sol Max is.",
    strengths: ["Solana chain context", "on-chain lookups", "wallet and token questions"],
    best_for: ["what's on Solana", "check this wallet / token on-chain", "Solana question"],
    keywords: ["solana", "sol max", "on-chain", "onchain", "spl token"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: null,
      signup_url: null,
      steps: ["Sol Max has no confirmed app or API yet — use it by hand: paste the seat prompt into whatever Sol Max turns out to be, and file the answer back", "If Popeye confirms an app or API for Sol Max, add its link steps here and regenerate"],
    },
    website: null,
  },
  {
    // Added Dec 6, 2026 on Popeye's word ("4 Neon"). Read as FOUR Neon seats
    // (Neon 1–4, distinct database jobs). Ambiguity flagged in
    // docs/COUNCIL-SEATS-DEC6.md: if he meant one Neon, collapse these to a
    // single seat. Neon = serverless Postgres (neon.tech). Manual
    // paste-and-copy only; no keys, no direct calls.
    id: "neon_1",
    name: "Neon 1",
    purpose: "Database schema design — the brain's architect. What tables, what shape, what indexes.",
    strengths: ["schema design", "table shape", "indexes and relations"],
    best_for: ["design the schema", "what tables do we need", "how should this data be shaped"],
    keywords: ["neon schema", "neon database schema", "schema design", "neon tables"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://neon.tech/docs",
      signup_url: "https://neon.tech/",
      steps: ["Neon 1 is a manual seat — paste the seat prompt into the Neon console / SQL editor by hand", "For API access, a Neon API key would be needed; none exists, and none is to be created without Popeye's say-so"],
    },
    website: "https://neon.tech/",
  },
  {
    id: "neon_2",
    name: "Neon 2",
    purpose: "Database queries and reads — the brain's librarian. What to fetch, how to ask, what it returns.",
    strengths: ["SQL queries", "reading data", "finding rows and patterns"],
    best_for: ["write the query", "fetch this from the database", "what does the data say"],
    keywords: ["neon query", "neon sql", "query the database", "neon read"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://neon.tech/docs",
      signup_url: "https://neon.tech/",
      steps: ["Neon 2 is a manual seat — paste the seat prompt into the Neon console / SQL editor by hand", "For API access, a Neon API key would be needed; none exists, and none is to be created without Popeye's say-so"],
    },
    website: "https://neon.tech/",
  },
  {
    id: "neon_3",
    name: "Neon 3",
    purpose: "Database migrations and writes — the brain's scribe. Safe changes, in order, reversible where possible.",
    strengths: ["migrations", "safe writes", "schema changes"],
    best_for: ["migrate the schema", "write this change safely", "add a table / column"],
    keywords: ["neon migration", "neon migrate", "migrate the database", "neon write"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://neon.tech/docs",
      signup_url: "https://neon.tech/",
      steps: ["Neon 3 is a manual seat — paste the seat prompt into the Neon console / SQL editor by hand", "For API access, a Neon API key would be needed; none exists, and none is to be created without Popeye's say-so"],
    },
    website: "https://neon.tech/",
  },
  {
    id: "neon_4",
    name: "Neon 4",
    purpose: "Database health, backups, and monitoring — the brain's watchdog. Is it up, is it safe, what broke.",
    strengths: ["health checks", "backups", "monitoring and alerts"],
    best_for: ["is the database healthy", "back up the data", "what broke in the database"],
    keywords: ["neon health", "neon backup", "neon monitoring", "database health"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://neon.tech/docs",
      signup_url: "https://neon.tech/",
      steps: ["Neon 4 is a manual seat — paste the seat prompt into the Neon console by hand", "For API access, a Neon API key would be needed; none exists, and none is to be created without Popeye's say-so"],
    },
    website: "https://neon.tech/",
  },
  {
    // Added Dec 6, 2026 on Popeye's word. AI app builders — each gets the
    // seat matching its strength. Free-tier / paid facts below are Popeye's
    // stated facts, recorded as given, not re-priced. All four are manual
    // paste-and-copy seats: no paid plans, no sign-ups, no API keys, no spend.
    id: "lovable",
    name: "Lovable",
    purpose: "Non-technical full-stack MVPs — the brain's MVP builder. Generates React/TypeScript with a built-in backend. Free tier: 30 credits/month; Paid: $25/mo (Popeye's stated facts).",
    strengths: ["full-stack MVPs", "React/TypeScript generation", "built-in backend", "non-technical friendly"],
    best_for: ["build an MVP", "full-stack app without writing code", "React app with a backend"],
    keywords: ["lovable", "mvp", "full-stack mvp", "build an mvp", "no-code app"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://lovable.dev/",
      signup_url: "https://lovable.dev/",
      steps: ["Lovable is a manual seat — paste the seat prompt into Lovable by hand", "Free tier is 30 credits/month; Paid is $25/mo (Popeye's stated facts). No plan is to be bought and no account created without his say-so"],
    },
    website: "https://lovable.dev/",
  },
  {
    id: "v0",
    name: "v0",
    purpose: "Clean, professional React/Next.js frontends — the brain's frontend polisher. Deploys to Vercel. Free: 7 messages/day; Paid: $20/mo (Popeye's stated facts).",
    strengths: ["React/Next.js frontends", "clean professional UI", "Vercel deployment"],
    best_for: ["polish the frontend", "clean landing page", "Next.js frontend"],
    keywords: ["v0", "vercel v0", "frontend", "next.js frontend", "polish the frontend", "landing page"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://v0.app/",
      signup_url: "https://v0.app/",
      steps: ["v0 is a manual seat — paste the seat prompt into v0 by hand", "Free is 7 messages/day; Paid is $20/mo (Popeye's stated facts). No plan is to be bought and no account created without his say-so"],
    },
    website: "https://v0.app/",
  },
  {
    id: "bolt_new",
    name: "Bolt.new",
    purpose: "Fast prototypes — the brain's home builder. Bolt.new is this app's home: the Pit Lane app itself was built here. Uses Bolt Cloud for backend. Free: 1M tokens/mo; Paid: $25/mo (Popeye's stated facts).",
    strengths: ["fast prototypes", "this app's home", "Bolt Cloud backend"],
    best_for: ["build a fast prototype", "prototype it in Bolt", "fastest working version"],
    keywords: ["bolt.new", "bolt", "fast prototype", "prototype in bolt", "build it in bolt"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://bolt.new/",
      signup_url: "https://bolt.new/",
      steps: ["Bolt.new is a manual seat — paste the seat prompt into Bolt.new by hand", "Free is 1M tokens/mo; Paid is $25/mo (Popeye's stated facts). No plan is to be bought and no account created without his say-so"],
    },
    website: "https://bolt.new/",
  },
  {
    id: "replit",
    name: "Replit",
    purpose: "Full cloud IDE experience — the brain's cloud workshop. Supports web and mobile, in the browser. Free Starter plan; Paid from ~$18/mo (annual) (Popeye's stated facts).",
    strengths: ["cloud IDE", "web and mobile", "in-browser development"],
    best_for: ["build in the cloud IDE", "mobile app in the browser", "full IDE in the cloud"],
    keywords: ["replit", "cloud ide", "mobile app", "build in the browser", "replit app"],
    api: null,
    link: {
      method: "manual",
      env: null,
      docs_url: "https://replit.com/",
      signup_url: "https://replit.com/",
      steps: ["Replit is a manual seat — paste the seat prompt into Replit by hand", "Free Starter plan; Paid from ~$18/mo annual (Popeye's stated facts). No plan is to be bought and no account created without his say-so"],
    },
    website: "https://replit.com/",
  },
];

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) ?? null;
}

export function providerIds() {
  return PROVIDERS.map((p) => p.id);
}

// Senders allowed on the brain bus: the 24 providers plus the app itself,
// the brain router, and the user.
export const BUS_SENDERS = [...providerIds(), "app", "brain", "user"];
export const BUS_RECIPIENTS = [...providerIds(), "all", "app", "brain", "user"];

// --- Single source of truth for routing, kinds, and council seats ---------
// The UI registry (src/features/master/brainRegistry.generated.ts) is
// generated from this file by mcp-server/sync-providers.mjs — never edited
// by hand. Both routers (brain.mjs routeTask and the UI's routeBrain) score
// providers with the SAME rule over the SAME keyword lists, so the two
// halves of the brain can never disagree again.
// Scoring rule (shared, both sides): for each provider keyword, longest
// first, skip a keyword that is a substring of one already matched;
// multi-word keywords count 2, single words count 1. Ties break by
// registry order. If every score is 0, the lead is ChatGPT (generalist),
// second is Claude, third is Perplexity.

/** Job kinds a task can be. Every provider has exactly one primary kind. */
export const JOB_KINDS = [
  "research", "reasoning", "design", "private", "code", "realtime",
  "automation", "writing", "general",
];

/** Keywords that mark a task as a given job kind. */
export const CATEGORY_KEYWORDS = {
  research: ["research", "cite", "citation", "source", "sources", "find out", "compare", "what is", "news", "latest", "web", "look up", "investigate"],
  reasoning: ["reason", "reasoning", "math", "maths", "calculate", "prove", "proof", "logic", "solve", "equation", "debug the logic", "think through", "step by step"],
  design: ["design", "logo", "graphic", "poster", "artwork", "mockup", "visual", "brand", "cover", "flyer", "image", "draw"],
  private: ["private", "my docs", "my lyrics", "my notes", "my files", "personal", "local", "notebook", "my draft", "my songs"],
  code: ["code", "function", "bug", "implement", "refactor", "typescript", "react", "script", "build this", "fix the code", "program"],
  realtime: ["real-time", "realtime", "live", "breaking", "right now", "today", "trending", "twitter", "on x"],
  automation: ["automate", "multi-step", "do it for me", "handle this", "take care of", "schedule", "agent", "run this for me"],
  writing: ["write", "lyric", "lyrics", "song", "essay", "story", "caption", "copy", "long-form", "poem"],
  general: [],
};

/** Each provider's primary job kind — where its learning counts. */
export const PROVIDER_KIND = {
  deepseek: "reasoning",
  claude: "writing",
  chatgpt: "general",
  gemini: "general",
  gemini_enterprise: "general",
  ai_studio: "general",
  grok: "realtime",
  grok_bot: "general",
  perplexity: "research",
  manus: "automation",
  copilot: "code",
  microsoft_designer: "design",
  anythingllm: "private",
  termux: "automation",
  runable: "code",
  sol_max: "realtime",
  neon_1: "design",
  neon_2: "research",
  neon_3: "code",
  neon_4: "automation",
  lovable: "code",
  v0: "design",
  bolt_new: "code",
  replit: "automation",
};

/** The seat job each provider does when it is NOT one of the top 3 leads.
 * Assigned from the provider's purpose — a real job, not filler. The top 3
 * seats are "Lead", "Second", "Third" and answer the task itself. */
export const COUNCIL_ROLES = {
  deepseek: "Logic check — verify the reasoning holds, and flag any leap that doesn't follow.",
  claude: "Long-form draft — write the answer up properly, in full sentences.",
  chatgpt: "Generalist review — sanity-check the whole answer for gaps and nonsense.",
  gemini: "Workspace check — anything in Google docs, mail, or images that bears on this.",
  gemini_enterprise: "Org check — internal docs, meetings, and policy angle.",
  ai_studio: "Prompt check — is the question itself well-formed, and what would make it sharper?",
  grok: "Live check — anything happening right now that changes the answer.",
  grok_bot: "Quick take — the fast second opinion, in a sentence or two.",
  perplexity: "Fact-check — sources for every claim, and flag anything unverified.",
  manus: "Doer — turn the answer into a deliverable, a plan, or next steps.",
  copilot: "Code check — any code in the answer: is it right, complete, runnable?",
  microsoft_designer: "Visual — what should this look like? A poster, a card, a layout.",
  anythingllm: "Memory check — what did I already write about this in my own docs and lyrics?",
  termux: "On-device check — anything to run on the phone itself to verify or fetch this.",
  runable: "Prove it — run the code in a sandbox and verify it actually works.",
  sol_max: "Chain check — anything on Solana / on-chain that bears on this.",
  neon_1: "Schema check — is the data shaped right for this?",
  neon_2: "Query check — what would the database say about this?",
  neon_3: "Migration check — what change would this need, and is it safe?",
  neon_4: "Health check — is the database up, backed up, and safe?",
  lovable: "MVP check — can this be a working full-stack MVP, and what's the smallest version?",
  v0: "Frontend check — how should this look? Clean, professional, shippable.",
  bolt_new: "Prototype check — build the fastest working version of this first.",
  replit: "Cloud check — run it in the cloud IDE; web or mobile, what breaks?",
};
