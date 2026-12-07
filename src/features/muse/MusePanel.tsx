import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Brain, Check, Copy, Lightbulb, MessageSquare, Send, ShieldCheck, Sparkles,
  Users, X, type LucideIcon,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { readConsoleSnapshot } from "@/lib/consoleData";
import {
  BRAIN_PROVIDERS, netTrustFromSnapshot, planCouncil, routeBrain,
  type CouncilPlan,
} from "../master/brainProviders";
import { BRAIN_MEMORY_SNAPSHOT } from "../master/brainRegistry.generated";
import {
  MUSE_GREETING, NEVER_SPEND_PRINCIPLE, acquiredVsSpentLine,
  classifyIntent, costGuardLine, describeMode, explainTab, inMemoryStore,
  museTrust, queueCouncilJob, recallMemory, recordApprovedSpend,
  recordMuseFeedback, refuseForbidden, rememberFact, runWaterfallSimulation,
  verifiedFacts, type MemoryStore, type MuseMode,
} from "./muse";
import "../master/brain.css";
import "./muse.css";

/* In-app Muse — a clone of Muse inside the cockpit.
 *
 * Voice: short, direct, action-first. Shows its work: which minds it would
 * ask, what it checked, what is still unverified.
 *
 * COST GUARD (hard rule): Muse never calls a paid provider and never burns
 * tokens. The council is manual paste-and-copy — the panel plans the council
 * and shows ready-to-paste prompts, the operator runs them by hand. No auto
 * fan-out to all 24 minds. Quiet mode answers from local memory/data only.
 *
 * NEVER SPEND. ALWAYS ACQUIRE AND COMPOUND ACQUISITION. The app acquires
 * (revenue, customers, data, assets) and compounds it. Muse never spends,
 * never auto-buys, never auto-pays. A spend only exists if Popeye logged
 * one he approved himself.
 *
 * HARD RULE (same as the Overseer): no real ledger writes, no Stripe writes,
 * no USDC transfers, no signing, no escrow claims. Forbidden requests are
 * refused with a safe alternative. */

const MEMORY_KEY = "muse.memory.v1";

function loadMemory(): MemoryStore {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    const seed = raw ? JSON.parse(raw) : [];
    return inMemoryStore(Array.isArray(seed) ? seed : []);
  } catch {
    return inMemoryStore();
  }
}

type ChatMessage = {
  id: string;
  role: "muse" | "user";
  text: string;
  stamp?: string;
  lead?: string;
  kind?: string;
};

const PROVIDER_ICONS: Record<string, LucideIcon> = {
  deepseek: Brain, claude: MessageSquare, chatgpt: MessageSquare, gemini: Sparkles,
  grok: Lightbulb, grok_bot: MessageSquare, perplexity: Lightbulb, manus: Users,
  sol_max: ShieldCheck, neon_1: Brain, neon_2: Lightbulb, neon_3: Users, neon_4: ShieldCheck,
  lovable: Sparkles, v0: MessageSquare, bolt_new: Brain, replit: Users,
};

type Props = {
  onClose: () => void;
  stop: ReactNode;
  onGo: (id: string) => void;
};

let messageSeq = 0;
function nextId(): string {
  messageSeq += 1;
  return `mu-${Date.now().toString(36)}-${messageSeq}`;
}

export default function MusePanel({ onClose, stop, onGo }: Props) {
  const memoryRef = useRef<MemoryStore | null>(null);
  if (memoryRef.current === null) memoryRef.current = loadMemory();
  const memory = memoryRef.current;
  const [memVersion, setMemVersion] = useState(0);
  const [mode, setMode] = useState<MuseMode>("council");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: nextId(), role: "muse", text: MUSE_GREETING },
  ]);
  const [council, setCouncil] = useState<CouncilPlan | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [live, setLive] = useState<{ state: "idle" | "loading" | "ok" | "error"; text: string }>(
    { state: "idle", text: "Live data not pulled yet." },
  );
  const [spendDraft, setSpendDraft] = useState("");
  const [showSpend, setShowSpend] = useState(false);
  const trust = museTrust(memory);

  useEffect(() => {
    try {
      localStorage.setItem(MEMORY_KEY, JSON.stringify(memory.get()));
    } catch {
      /* Storage unavailable — memory stays in this session only. */
    }
  }, [memVersion, memory]);

  function pushMessage(message: Omit<ChatMessage, "id">): void {
    setMessages((current) => [...current, { ...message, id: nextId() }]);
  }

  function bumpMemory(): void {
    setMemVersion((version) => version + 1);
  }

  async function copyText(text: string, key: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
    }
    setCopied(key);
    window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
  }

  function answer(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    pushMessage({ role: "user", text: trimmed });
    const intent = classifyIntent(trimmed);

    if (intent === "forbidden") {
      pushMessage({ role: "muse", text: refuseForbidden(trimmed) });
      return;
    }
    if (intent === "simulate") {
      pushMessage({ role: "muse", text: runWaterfallSimulation(trimmed), stamp: "SIMULATION" });
      return;
    }
    if (intent === "remember") {
      const fact = trimmed.replace(/^remember\b[:\s]*/i, "").replace(/^that\s+/i, "");
      rememberFact(memory, fact);
      bumpMemory();
      pushMessage({ role: "muse", text: `Got it. Remembered: "${fact}" — local only, stays in this browser.` });
      return;
    }
    if (intent === "explain-tab") {
      pushMessage({ role: "muse", text: explainTab(trimmed) ?? "No tab matches that." });
      return;
    }
    if (intent === "queue-council") {
      if (mode === "quiet") {
        pushMessage({
          role: "muse",
          text: "Quiet mode is on — I don't plan councils in quiet mode. Flip to council mode and I'll plan the 24 minds for you. Still $0: you paste the prompts, I call nobody.",
        });
        return;
      }
      const task = trimmed.replace(/^(queue (a )?council|ask the council|draft (a )?job|plan a council)[:\s]*/i, "") || trimmed;
      const plan = planCouncil(task, { ...netTrustFromSnapshot(BRAIN_MEMORY_SNAPSHOT), ...trust });
      setCouncil(plan);
      queueCouncilJob(memory, { task, councilId: plan.councilId, lead: plan.lead.name });
      bumpMemory();
      pushMessage({
        role: "muse",
        text: `Council planned — ${plan.councilId}, kind ${plan.kind}. Lead: ${plan.lead.name}, second ${plan.second.name}, third ${plan.third.name}. ` +
          `I did NOT ask anyone — copy each seat's prompt below, paste it into its app, file answers back with brain_send. That's the whole cost: $0.`,
        lead: plan.lead.id,
        kind: plan.kind,
      });
      return;
    }
    if (intent === "ask-data") {
      if (live.state === "ok") {
        pushMessage({ role: "muse", text: live.text });
      } else {
        pushMessage({
          role: "muse",
          text: "I haven't pulled live data yet — tap “Check live data” below and I'll read the console snapshot. " +
            "If it fails I'll tell you exactly what's blocking it instead of guessing. What I know without a connection:\n" +
            verifiedFacts().map((fact) => `• ${fact}`).join("\n"),
        });
      }
      return;
    }
    // General: route the question, show which minds it would ask, no calls.
    if (mode === "quiet") {
      const hits = recallMemory(memory, trimmed);
      pushMessage({
        role: "muse",
        text: hits.length > 0
          ? `Quiet mode — from what you told me:\n${hits.map((hit) => `• ${hit.text}`).join("\n")}`
          : "Quiet mode — nothing in local memory matches that, and I won't ask the council in quiet mode. Tell me a fact to remember, or flip to council mode.",
      });
      return;
    }
    const route = routeBrain(trimmed, { ...netTrustFromSnapshot(BRAIN_MEMORY_SNAPSHOT), ...trust });
    pushMessage({
      role: "muse",
      text: `I'd ask ${route.provider.name} first (${route.provider.purpose}) — ${route.reasons[0]} ` +
        `Runner-up ${route.runnerUp.name}, third ${route.third.name}. Kind: ${route.kind}. ` +
        `No one asked yet: say “queue a council” and I'll plan all 24 seats with copy-ready prompts.`,
      lead: route.provider.id,
      kind: route.kind,
    });
  }

  async function checkLiveData(): Promise<void> {
    setLive({ state: "loading", text: "Reading the console snapshot…" });
    const result = await readConsoleSnapshot(supabase);
    if (!result.ok) {
      const text = `Live data unavailable: ${result.reason}. Unblock: sign in with an operator account and make sure the rise_console_snapshot RPC exists. I won't guess numbers.`;
      setLive({ state: "error", text });
      pushMessage({ role: "muse", text });
      return;
    }
    const snapshot = result.snapshot;
    const count = (key: string): number => {
      const value = snapshot[key];
      return Array.isArray(value) ? value.length : 0;
    };
    const text = `Live snapshot (as of ${String(snapshot.asOf ?? "unknown")}): ` +
      `${count("lanes")} lanes, ${count("agents")} agents, ${count("alerts")} alerts, ` +
      `${count("recordedJobs")} recorded jobs, ${count("factions")} factions. ` +
      `Owner wallet: ${String(snapshot.ownerWallet ?? "not in snapshot")}. Read-only — I can explain any row, I can't change one.`;
    setLive({ state: "ok", text });
    pushMessage({ role: "muse", text });
  }

  function submit(e: FormEvent): void {
    e.preventDefault();
    const text = input;
    setInput("");
    answer(text);
  }

  function logApprovedSpend(): void {
    const amount = Number(spendDraft.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      pushMessage({ role: "muse", text: "That doesn't look like an amount. Type a number — this only logs a spend you already approved yourself." });
      return;
    }
    recordApprovedSpend(memory, { detail: "Spend logged in the Muse panel", amountUsd: amount });
    bumpMemory();
    setSpendDraft("");
    setShowSpend(false);
    pushMessage({ role: "muse", text: `Logged: you approved $${amount.toFixed(2)}. Spent total is now $${acquiredVsSpentLine(memory).match(/Spent: \$([\d.]+)/)?.[1] ?? "?"}. I still can't spend anything on my own.` });
  }

  const oneTaps: Array<{ label: string; text: string }> = [
    { label: "What can you do?", text: "What can you do?" },
    { label: "Explain LEDGER", text: "Explain the LEDGER tab" },
    { label: "Simulate $100 waterfall", text: "Simulate a $100 waterfall at 2.9%" },
    { label: "What did I tell you?", text: "What did I tell you?" },
  ];

  return (
    <div className="ab" role="dialog" aria-modal="true" aria-label="Muse">
      <div className="ab-shell">
        <header className="ab-head">
          <span className="ab-title">
            <MessageSquare size={19} aria-hidden="true" />
            <span>
              <strong>MUSE</strong>
              <small>In the app · short, direct, action-first</small>
            </span>
          </span>
          <button type="button" className="ab-close" aria-label="Close Muse" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <p className="ab-status mu-guard" role="status">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>{costGuardLine()}</span>
        </p>
        <p className="ab-note mu-principle">
          <strong>{NEVER_SPEND_PRINCIPLE}</strong> — the app acquires (revenue, customers, data, assets) and compounds it.
          I never spend, never auto-buy, never auto-pay. {acquiredVsSpentLine(memory)}
        </p>

        <div className="mu-mode" role="group" aria-label="Muse mode">
          <button
            type="button"
            aria-pressed={mode === "council"}
            className={mode === "council" ? "mu-mode-on" : ""}
            onClick={() => setMode("council")}
          >
            Council mode
          </button>
          <button
            type="button"
            aria-pressed={mode === "quiet"}
            className={mode === "quiet" ? "mu-mode-on" : ""}
            onClick={() => setMode("quiet")}
          >
            Quiet mode
          </button>
          <span className="ab-note">{describeMode(mode)}</span>
        </div>

        <section className="ab-panel mu-chat" aria-label="Chat with Muse">
          <div className="mu-messages">
            {messages.map((message) => (
              <div key={message.id} className={`mu-msg mu-msg-${message.role}`}>
                <p>
                  <strong>{message.role === "muse" ? "Muse" : "You"}: </strong>
                  {message.text}
                </p>
                {message.stamp && <span className="mu-stamp">{message.stamp}</span>}
                {message.role === "muse" && message.lead && (
                  <button
                    type="button"
                    className="ab-copy"
                    onClick={() => {
                      recordMuseFeedback(memory, {
                        provider: message.lead ?? "chatgpt",
                        jobKind: message.kind ?? "general",
                        outcome: "good",
                      });
                      bumpMemory();
                    }}
                  >
                    👍 That helped
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="mu-taps" aria-label="One-tap actions">
            {oneTaps.map((tap) => (
              <button key={tap.label} type="button" onClick={() => answer(tap.text)}>
                {tap.label}
              </button>
            ))}
            <button type="button" onClick={() => void checkLiveData()} disabled={live.state === "loading"}>
              Check live data
            </button>
            <button type="button" onClick={() => { setShowSpend((show) => !show); }}>
              I approved a spend
            </button>
          </div>
          {showSpend && (
            <div className="mu-spend">
              <p className="ab-note">Only log a spend YOU already approved. Muse can never spend on its own.</p>
              <input
                type="text"
                inputMode="decimal"
                value={spendDraft}
                onChange={(e) => setSpendDraft(e.target.value)}
                placeholder="Amount in $ — e.g. 5"
                aria-label="Approved spend amount in dollars"
              />
              <button type="button" onClick={logApprovedSpend}>Log my approved spend</button>
            </div>
          )}

          <form onSubmit={submit}>
            <input
              type="text"
              className="ab-task"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Muse… e.g. explain LEDGER, or simulate a $100 waterfall"
              aria-label="Message to Muse"
            />
            <button type="submit" className="ab-ask" disabled={!input.trim()}>
              <Send size={14} aria-hidden="true" /> Ask Muse
            </button>
          </form>
        </section>

        {council && (
          <section className="ab-panel" aria-label="Council plan">
            <h2><Users size={14} aria-hidden="true" /> Council {council.councilId} — planned, not run</h2>
            <p className="ab-note">
              Lead: {council.lead.name} · Second: {council.second.name} · Third: {council.third.name} ·
              kind {council.kind}. Copy each prompt, paste it into its app, file answers back with{" "}
              <code>brain_send</code>, subject <code>{council.councilId}</code>. Cost: $0 — nobody was called.
            </p>
            <div className="ab-seat-grid">
              {council.seats.slice(0, 3).map((seat) => {
                const Icon = PROVIDER_ICONS[seat.provider.id] ?? Brain;
                const copyKey = `muse-seat-${seat.seat}`;
                return (
                  <article className="ab-seat" key={seat.seat}>
                    <header>
                      <Icon size={16} aria-hidden="true" />
                      <strong>{seat.provider.name}</strong>
                      <span className="ab-seat-num">Seat {seat.seat}</span>
                      <span className="ab-pill">Needs paste</span>
                    </header>
                    <p className="ab-seat-role">{seat.role}</p>
                    <pre className="ab-seat-prompt" aria-label={`Prompt for ${seat.provider.name}`}>{seat.prompt}</pre>
                    <button type="button" className="ab-copy" onClick={() => void copyText(seat.prompt, copyKey)}>
                      {copied === copyKey ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                      {copied === copyKey ? "Copied" : "Copy prompt"}
                    </button>
                  </article>
                );
              })}
            </div>
            <p className="ab-note">
              The other 12 seats are in the full council plan — open the App Brain to see them all.
            </p>
          </section>
        )}

        <section className="ab-panel" aria-label="What Muse remembers">
          <h2><Lightbulb size={14} aria-hidden="true" /> What I remember</h2>
          {memory.get().length === 0 ? (
            <p className="ab-note">Nothing yet — say “remember that …” and I&apos;ll keep it here, local only.</p>
          ) : (
            <ul className="ab-lessons">
              {memory.get().slice(-8).map((entry) => (
                <li key={entry.id}>{entry.text}</li>
              ))}
            </ul>
          )}
          <p className="ab-note">
            {BRAIN_PROVIDERS.filter((p) => p.status === "linked").length} of {BRAIN_PROVIDERS.length} providers linked.
            Nothing here is connected yet — linking happens in the MCP server, never with a key typed into the browser.
          </p>
          <div className="ab-stop">{stop}</div>
          <div className="ab-tabs">
            <button type="button" onClick={() => onGo("command")}>COMMAND</button>
            <button type="button" onClick={() => onGo("ledger")}>LEDGER</button>
            <button type="button" onClick={() => onGo("sales")}>SALES</button>
            <button type="button" onClick={() => onGo("mint")}>MINT</button>
          </div>
        </section>
      </div>
    </div>
  );
}
