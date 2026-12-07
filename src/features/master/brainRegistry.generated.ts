// GENERATED — do not edit by hand. Source of truth: mcp-server/providers.mjs
// Regenerate with: node mcp-server/sync-providers.mjs
// This file is the UI's copy of the brain registry. If it disagrees with
// providers.mjs, the drift test in mcp-server/tests/ fails the build.

export const BRAIN_REGISTRY = [
  {
    "id": "deepseek",
    "name": "DeepSeek",
    "purpose": "Deep reasoning, math, and code review — the brain's careful thinker.",
    "bestFor": [
      "step-by-step reasoning",
      "math and logic",
      "code review and debugging",
      "algorithms"
    ],
    "linkMethod": "DEEPSEEK_API_KEY",
    "website": "https://chat.deepseek.com/"
  },
  {
    "id": "claude",
    "name": "Claude",
    "purpose": "Long-form writing, lyrics, and careful code and analysis — the brain's writer.",
    "bestFor": [
      "long-form writing",
      "lyrics and verse",
      "careful analysis",
      "large-document reasoning"
    ],
    "linkMethod": "ANTHROPIC_API_KEY",
    "website": "https://claude.ai/"
  },
  {
    "id": "chatgpt",
    "name": "ChatGPT",
    "purpose": "Generalist fallback and image briefs — the brain's all-rounder.",
    "bestFor": [
      "general knowledge",
      "quick explanations",
      "brainstorming",
      "image generation briefs"
    ],
    "linkMethod": "OPENAI_API_KEY",
    "website": "https://chatgpt.com/"
  },
  {
    "id": "gemini",
    "name": "Gemini",
    "purpose": "Google workspace and multimodal understanding — the brain's Google hand.",
    "bestFor": [
      "Gmail / Drive / Docs context",
      "photos and video understanding",
      "translation",
      "Google Workspace"
    ],
    "linkMethod": "GEMINI_API_KEY",
    "website": "https://gemini.google.com/"
  },
  {
    "id": "gemini_enterprise",
    "name": "Gemini Enterprise",
    "purpose": "Enterprise workspace and org docs context — the brain's company hand. Separate from consumer Gemini: it answers from org data, not personal chats.",
    "bestFor": [
      "org-wide docs search",
      "meeting notes and internal knowledge",
      "enterprise compliance context"
    ],
    "linkMethod": "GOOGLE_WORKSPACE_OAUTH",
    "website": "https://cloud.google.com/gemini"
  },
  {
    "id": "ai_studio",
    "name": "AI Studio",
    "purpose": "Gemini prototyping and prompt tuning — the brain's workbench.",
    "bestFor": [
      "prompt prototyping",
      "model comparison",
      "tuning prompts before they go live",
      "structured output tests"
    ],
    "linkMethod": "GEMINI_API_KEY",
    "website": "https://aistudio.google.com/"
  },
  {
    "id": "grok",
    "name": "Grok",
    "purpose": "Real-time X/news and the unfiltered first take — the brain's live wire.",
    "bestFor": [
      "live X / Twitter context",
      "breaking news",
      "trending topics",
      "blunt first takes"
    ],
    "linkMethod": "XAI_API_KEY",
    "website": "https://x.com/i/grok"
  },
  {
    "id": "grok_bot",
    "name": "Grok Bot",
    "purpose": "Quick conversational replies and simple automation — the brain's fast talker.",
    "bestFor": [
      "short fast replies",
      "replying in chats",
      "simple automated responses"
    ],
    "linkMethod": "XAI_API_KEY",
    "website": "https://x.com/i/grok"
  },
  {
    "id": "perplexity",
    "name": "Perplexity",
    "purpose": "Web research with citations — the brain's researcher.",
    "bestFor": [
      "live web search",
      "answers with sources",
      "comparisons and reviews",
      "current prices and drops"
    ],
    "linkMethod": "PERPLEXITY_API_KEY",
    "website": "https://www.perplexity.ai/"
  },
  {
    "id": "manus",
    "name": "Manus",
    "purpose": "Autonomous multi-step tasks that end in a deliverable — the brain's doer.",
    "bestFor": [
      "multi-step autonomous work",
      "web research reports",
      "building files and deliverables",
      "task tracking"
    ],
    "linkMethod": "MANUS_API_KEY",
    "website": "https://manus.im/"
  },
  {
    "id": "copilot",
    "name": "Copilot",
    "purpose": "In-editor code completion — the brain's pair programmer.",
    "bestFor": [
      "code completion inside the editor",
      "snippets and boilerplate",
      "inline suggestions"
    ],
    "linkMethod": "GITHUB_TOKEN",
    "website": "https://github.com/features/copilot"
  },
  {
    "id": "microsoft_designer",
    "name": "Microsoft Designer",
    "purpose": "Visual design and social art briefs — the brain's art desk.",
    "bestFor": [
      "posters and flyers",
      "social posts and thumbnails",
      "brand visuals",
      "design briefs"
    ],
    "linkMethod": "MICROSOFT_ACCOUNT_LINK",
    "website": "https://designer.microsoft.com/"
  },
  {
    "id": "anythingllm",
    "name": "AnythingLLM",
    "purpose": "Private local RAG over his own docs and lyrics — the brain's memory. Private docs are never sent to any outside provider.",
    "bestFor": [
      "searches only your own documents",
      "lyrics and notes Q&A",
      "runs locally",
      "no private data leaves the machine"
    ],
    "linkMethod": "ANYTHINGLLM_API_KEY",
    "website": "http://localhost:3001/"
  },
  {
    "id": "termux",
    "name": "Termux",
    "purpose": "On-device Android terminal execution — the brain's hands on the phone.",
    "bestFor": [
      "runs commands on the phone itself",
      "local files and tools",
      "no cloud round-trip"
    ],
    "linkMethod": "TERMUX_SSH_KEY",
    "website": "https://termux.dev/"
  },
  {
    "id": "runable",
    "name": "Runable",
    "purpose": "Run code and agents in a sandbox and verify the result — the brain's proving ground.",
    "bestFor": [
      "sandboxed code execution",
      "verifying agent output by running it",
      "isolated runs"
    ],
    "linkMethod": "RUNABLE_API_KEY",
    "website": null
  },
  {
    "id": "sol_max",
    "name": "Sol Max",
    "purpose": "Solana / on-chain context — the brain's chain scout. Identity unconfirmed (Popeye's wording, Dec 6); treat as provisional until he confirms what Sol Max is.",
    "bestFor": [
      "Solana chain context",
      "on-chain lookups",
      "wallet and token questions"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": null
  },
  {
    "id": "neon_1",
    "name": "Neon 1",
    "purpose": "Database schema design — the brain's architect. What tables, what shape, what indexes.",
    "bestFor": [
      "schema design",
      "table shape",
      "indexes and relations"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://neon.tech/"
  },
  {
    "id": "neon_2",
    "name": "Neon 2",
    "purpose": "Database queries and reads — the brain's librarian. What to fetch, how to ask, what it returns.",
    "bestFor": [
      "SQL queries",
      "reading data",
      "finding rows and patterns"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://neon.tech/"
  },
  {
    "id": "neon_3",
    "name": "Neon 3",
    "purpose": "Database migrations and writes — the brain's scribe. Safe changes, in order, reversible where possible.",
    "bestFor": [
      "migrations",
      "safe writes",
      "schema changes"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://neon.tech/"
  },
  {
    "id": "neon_4",
    "name": "Neon 4",
    "purpose": "Database health, backups, and monitoring — the brain's watchdog. Is it up, is it safe, what broke.",
    "bestFor": [
      "health checks",
      "backups",
      "monitoring and alerts"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://neon.tech/"
  },
  {
    "id": "lovable",
    "name": "Lovable",
    "purpose": "Non-technical full-stack MVPs — the brain's MVP builder. Generates React/TypeScript with a built-in backend. Free tier: 30 credits/month; Paid: $25/mo (Popeye's stated facts).",
    "bestFor": [
      "full-stack MVPs",
      "React/TypeScript generation",
      "built-in backend",
      "non-technical friendly"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://lovable.dev/"
  },
  {
    "id": "v0",
    "name": "v0",
    "purpose": "Clean, professional React/Next.js frontends — the brain's frontend polisher. Deploys to Vercel. Free: 7 messages/day; Paid: $20/mo (Popeye's stated facts).",
    "bestFor": [
      "React/Next.js frontends",
      "clean professional UI",
      "Vercel deployment"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://v0.app/"
  },
  {
    "id": "bolt_new",
    "name": "Bolt.new",
    "purpose": "Fast prototypes — the brain's home builder. Bolt.new is this app's home: the Pit Lane app itself was built here. Uses Bolt Cloud for backend. Free: 1M tokens/mo; Paid: $25/mo (Popeye's stated facts).",
    "bestFor": [
      "fast prototypes",
      "this app's home",
      "Bolt Cloud backend"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://bolt.new/"
  },
  {
    "id": "replit",
    "name": "Replit",
    "purpose": "Full cloud IDE experience — the brain's cloud workshop. Supports web and mobile, in the browser. Free Starter plan; Paid from ~$18/mo (annual) (Popeye's stated facts).",
    "bestFor": [
      "cloud IDE",
      "web and mobile",
      "in-browser development"
    ],
    "linkMethod": "MANUAL_PASTE",
    "website": "https://replit.com/"
  }
] as const;

export const PROVIDER_KEYWORDS: Record<string, string[]> = {
  "deepseek": [
    "reason",
    "reasoning",
    "math",
    "calculate",
    "prove",
    "proof",
    "logic",
    "debug",
    "review code",
    "code review",
    "algorithm",
    "puzzle",
    "step by step",
    "think through",
    "tradeoff",
    "trade-off",
    "compare options"
  ],
  "claude": [
    "lyric",
    "lyrics",
    "song",
    "verse",
    "poem",
    "write",
    "writing",
    "essay",
    "story",
    "draft",
    "long-form",
    "careful",
    "refactor",
    "rewrite",
    "explain in depth",
    "analyse",
    "analyze"
  ],
  "chatgpt": [
    "general",
    "quick question",
    "explain simply",
    "image",
    "picture",
    "brainstorm",
    "idea",
    "ideas",
    "summarise",
    "summarize",
    "summary",
    "what is",
    "help me",
    "chat"
  ],
  "gemini": [
    "google",
    "gmail",
    "drive",
    "google docs",
    "sheets",
    "calendar",
    "photo",
    "video",
    "multimodal",
    "translate",
    "workspace",
    "understand this image"
  ],
  "gemini_enterprise": [
    "enterprise",
    "company",
    "team",
    "org",
    "internal docs",
    "meeting notes",
    "corporate",
    "policy",
    "organisation",
    "organization",
    "workspace admin"
  ],
  "ai_studio": [
    "prototype",
    "prompt tuning",
    "tune",
    "tuning",
    "test prompt",
    "experiment",
    "compare models",
    "ai studio",
    "playground",
    "try this prompt"
  ],
  "grok": [
    "news",
    "trending",
    "twitter",
    "x.com",
    "breaking",
    "now",
    "today",
    "live",
    "unfiltered",
    "hot take",
    "what happened",
    "realtime",
    "real-time",
    "viral",
    "happening now"
  ],
  "grok_bot": [
    "quick reply",
    "reply to",
    "auto reply",
    "auto-reply",
    "bot",
    "automate",
    "short answer",
    "fast chat",
    "message back"
  ],
  "perplexity": [
    "research",
    "search",
    "cite",
    "citation",
    "source",
    "sources",
    "find",
    "best",
    "review",
    "compare prices",
    "latest",
    "look up",
    "this week",
    "on the web",
    "what's the best"
  ],
  "manus": [
    "do it all",
    "autonomous",
    "end to end",
    "end-to-end",
    "full task",
    "research report",
    "multi-step",
    "handle everything",
    "delegate",
    "complete task",
    "run the whole",
    "build me",
    "do the whole"
  ],
  "copilot": [
    "autocomplete",
    "complete code",
    "in editor",
    "vscode",
    "ide",
    "suggest code",
    "snippet",
    "boilerplate",
    "inline code",
    "finish this function"
  ],
  "microsoft_designer": [
    "design",
    "poster",
    "flyer",
    "social post",
    "art",
    "graphic",
    "thumbnail",
    "banner",
    "logo",
    "cover",
    "visual",
    "instagram post",
    "sticker"
  ],
  "anythingllm": [
    "my docs",
    "my lyrics",
    "my notes",
    "private",
    "local",
    "my files",
    "search my",
    "what did i write",
    "my work",
    "personal",
    "knowledge base",
    "from my docs"
  ],
  "termux": [
    "termux",
    "android",
    "phone",
    "terminal",
    "shell",
    "run on my phone",
    "device",
    "local command",
    "on-device",
    "on my device"
  ],
  "runable": [
    "run code",
    "sandbox",
    "execute",
    "verify",
    "test code",
    "run this",
    "check output",
    "execute script",
    "run agent",
    "run it"
  ],
  "sol_max": [
    "solana",
    "sol max",
    "on-chain",
    "onchain",
    "spl token"
  ],
  "neon_1": [
    "neon schema",
    "neon database schema",
    "schema design",
    "neon tables"
  ],
  "neon_2": [
    "neon query",
    "neon sql",
    "query the database",
    "neon read"
  ],
  "neon_3": [
    "neon migration",
    "neon migrate",
    "migrate the database",
    "neon write"
  ],
  "neon_4": [
    "neon health",
    "neon backup",
    "neon monitoring",
    "database health"
  ],
  "lovable": [
    "lovable",
    "mvp",
    "full-stack mvp",
    "build an mvp",
    "no-code app"
  ],
  "v0": [
    "v0",
    "vercel v0",
    "frontend",
    "next.js frontend",
    "polish the frontend",
    "landing page"
  ],
  "bolt_new": [
    "bolt.new",
    "bolt",
    "fast prototype",
    "prototype in bolt",
    "build it in bolt"
  ],
  "replit": [
    "replit",
    "cloud ide",
    "mobile app",
    "build in the browser",
    "replit app"
  ]
};

export const CATEGORY_KEYWORDS: Record<string, string[]> = {
  "research": [
    "research",
    "cite",
    "citation",
    "source",
    "sources",
    "find out",
    "compare",
    "what is",
    "news",
    "latest",
    "web",
    "look up",
    "investigate"
  ],
  "reasoning": [
    "reason",
    "reasoning",
    "math",
    "maths",
    "calculate",
    "prove",
    "proof",
    "logic",
    "solve",
    "equation",
    "debug the logic",
    "think through",
    "step by step"
  ],
  "design": [
    "design",
    "logo",
    "graphic",
    "poster",
    "artwork",
    "mockup",
    "visual",
    "brand",
    "cover",
    "flyer",
    "image",
    "draw"
  ],
  "private": [
    "private",
    "my docs",
    "my lyrics",
    "my notes",
    "my files",
    "personal",
    "local",
    "notebook",
    "my draft",
    "my songs"
  ],
  "code": [
    "code",
    "function",
    "bug",
    "implement",
    "refactor",
    "typescript",
    "react",
    "script",
    "build this",
    "fix the code",
    "program"
  ],
  "realtime": [
    "real-time",
    "realtime",
    "live",
    "breaking",
    "right now",
    "today",
    "trending",
    "twitter",
    "on x"
  ],
  "automation": [
    "automate",
    "multi-step",
    "do it for me",
    "handle this",
    "take care of",
    "schedule",
    "agent",
    "run this for me"
  ],
  "writing": [
    "write",
    "lyric",
    "lyrics",
    "song",
    "essay",
    "story",
    "caption",
    "copy",
    "long-form",
    "poem"
  ],
  "general": []
};

export const PROVIDER_KIND: Record<string, string> = {
  "deepseek": "reasoning",
  "claude": "writing",
  "chatgpt": "general",
  "gemini": "general",
  "gemini_enterprise": "general",
  "ai_studio": "general",
  "grok": "realtime",
  "grok_bot": "general",
  "perplexity": "research",
  "manus": "automation",
  "copilot": "code",
  "microsoft_designer": "design",
  "anythingllm": "private",
  "termux": "automation",
  "runable": "code",
  "sol_max": "realtime",
  "neon_1": "design",
  "neon_2": "research",
  "neon_3": "code",
  "neon_4": "automation",
  "lovable": "code",
  "v0": "design",
  "bolt_new": "code",
  "replit": "automation"
};

export const COUNCIL_ROLES: Record<string, string> = {
  "deepseek": "Logic check — verify the reasoning holds, and flag any leap that doesn't follow.",
  "claude": "Long-form draft — write the answer up properly, in full sentences.",
  "chatgpt": "Generalist review — sanity-check the whole answer for gaps and nonsense.",
  "gemini": "Workspace check — anything in Google docs, mail, or images that bears on this.",
  "gemini_enterprise": "Org check — internal docs, meetings, and policy angle.",
  "ai_studio": "Prompt check — is the question itself well-formed, and what would make it sharper?",
  "grok": "Live check — anything happening right now that changes the answer.",
  "grok_bot": "Quick take — the fast second opinion, in a sentence or two.",
  "perplexity": "Fact-check — sources for every claim, and flag anything unverified.",
  "manus": "Doer — turn the answer into a deliverable, a plan, or next steps.",
  "copilot": "Code check — any code in the answer: is it right, complete, runnable?",
  "microsoft_designer": "Visual — what should this look like? A poster, a card, a layout.",
  "anythingllm": "Memory check — what did I already write about this in my own docs and lyrics?",
  "termux": "On-device check — anything to run on the phone itself to verify or fetch this.",
  "runable": "Prove it — run the code in a sandbox and verify it actually works.",
  "sol_max": "Chain check — anything on Solana / on-chain that bears on this.",
  "neon_1": "Schema check — is the data shaped right for this?",
  "neon_2": "Query check — what would the database say about this?",
  "neon_3": "Migration check — what change would this need, and is it safe?",
  "neon_4": "Health check — is the database up, backed up, and safe?",
  "lovable": "MVP check — can this be a working full-stack MVP, and what's the smallest version?",
  "v0": "Frontend check — how should this look? Clean, professional, shippable.",
  "bolt_new": "Prototype check — build the fastest working version of this first.",
  "replit": "Cloud check — run it in the cloud IDE; web or mobile, what breaks?"
};

export const JOB_KINDS = ["research","reasoning","design","private","code","realtime","automation","writing","general"] as const;

export type BrainMemorySnapshot = {
  trust: Record<string, Record<string, { good: number; bad: number }>>;
  lessons: string[];
  updatedAt: string | null;
};

export const BRAIN_MEMORY_SNAPSHOT: BrainMemorySnapshot = {
  "trust": {},
  "lessons": [],
  "updatedAt": null
};
