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
  "runable": "code"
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
  "runable": "Prove it — run the code in a sandbox and verify it actually works."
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
