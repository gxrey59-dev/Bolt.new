import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Bot, Brain, Briefcase, Calculator, Check, Code2, Coins, Copy, Database, ExternalLink, FlaskConical,
  Globe, Inbox, Lightbulb, Lock, MessageSquare, Palette, PenLine, Play, Radio, Search,
  Send, Sparkles, Terminal, Users, Workflow, X, Zap,
  type LucideIcon,
} from "lucide-react";
import {
  BRAIN_PROVIDERS, BRAIN_TABS, netTrustFromSnapshot, planCouncil, routeBrain,
  type CouncilPlan,
} from "./brainProviders";
import {
  BRAIN_MEMORY_SNAPSHOT, JOB_KINDS,
} from "./brainRegistry.generated";
import { deckLabels } from "./deckSections";
import type { DeckSection } from "./deckSections";
import "./brain.css";

/* Neural Savant — the cockpit's view of its twenty-four minds.
   Every provider starts "Not linked yet": the panel never shows a connected
   state it cannot prove. Linking happens in the MCP server's environment
   (mcp-server/README.md), never from this panel and never with a key typed
   into the browser. The council is a plan, not a live call: every seat gets a
   ready-to-paste prompt, every seat shows "Needs paste", and answers come back
   through the inbox (brain_send, subject = council id). App controls reuse the
   cockpit's own buttons, passed in as props — this panel creates no pause path
   of its own. */

const PROVIDER_ICONS: Record<string, LucideIcon> = {
  deepseek: Calculator,
  claude: PenLine,
  chatgpt: MessageSquare,
  gemini: Sparkles,
  gemini_enterprise: Briefcase,
  ai_studio: FlaskConical,
  grok: Radio,
  grok_bot: Bot,
  perplexity: Search,
  manus: Workflow,
  copilot: Code2,
  microsoft_designer: Palette,
  anythingllm: Lock,
  termux: Terminal,
  runable: Play,
  sol_max: Coins,
  neon_1: Database,
  neon_2: Search,
  neon_3: Code2,
  neon_4: Workflow,
  lovable: Sparkles,
  v0: Palette,
  bolt_new: Zap,
  replit: Globe,
};

const INBOX_EXAMPLE = `{
  "from": "perplexity",
  "to": "microsoft_designer",
  "subject": "drop research",
  "body": "Best graffiti supply drop this week, with sources.",
  "at": "2026-12-06T21:00:00.000Z"
}`;

type Props = {
  onClose: () => void;
  /** The cockpit's own confirm-gated PAUSE ALL button. */
  stop: ReactNode;
  onGo: (id: DeckSection) => void;
};

export default function BrainPanel({ onClose, stop, onGo }: Props) {
  const [task, setTask] = useState("");
  const [council, setCouncil] = useState<CouncilPlan | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const trust = useMemo(() => netTrustFromSnapshot(BRAIN_MEMORY_SNAPSHOT), []);
  const route = useMemo(() => (task.trim() ? routeBrain(task, trust) : null), [task, trust]);
  const linked = BRAIN_PROVIDERS.filter((p) => p.status === "linked").length;

  /* Most-trusted mind per job: highest net (good - bad), only when net >= 1. */
  const learned = useMemo(() => {
    const snapshotTrust = BRAIN_MEMORY_SNAPSHOT.trust ?? {};
    const bestByKind = JOB_KINDS.map((kind) => {
      let best: { name: string; net: number } | null = null;
      for (const provider of BRAIN_PROVIDERS) {
        const counts = snapshotTrust[provider.id]?.[kind];
        if (!counts) continue;
        const net = counts.good - counts.bad;
        if (net >= 1 && (!best || net > best.net)) best = { name: provider.name, net };
      }
      return best ? { kind, ...best } : null;
    }).filter((entry): entry is { kind: (typeof JOB_KINDS)[number]; name: string; net: number } => entry !== null);
    return { bestByKind, lessons: BRAIN_MEMORY_SNAPSHOT.lessons ?? [] };
  }, []);

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* Clipboard API unavailable (or denied): fall back to the old select-and-copy. */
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

  function askBrain(e: FormEvent) {
    e.preventDefault();
    if (!task.trim()) return;
    setCouncil(planCouncil(task.trim(), trust));
  }

  return (
    <div className="ab" role="dialog" aria-modal="true" aria-label="Neural Savant">
      <div className="ab-shell">
        <header className="ab-head">
          <span className="ab-title">
            <Brain size={19} aria-hidden="true" />
            <span>
              <strong>NEURAL SAVANT</strong>
              <small>One badass brain · twenty-four minds</small>
            </span>
          </span>
          <button type="button" className="ab-close" aria-label="Close Neural Savant" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <p className="ab-status" role="status">
          <i className="ab-led" aria-hidden="true" />
          {linked} of {BRAIN_PROVIDERS.length} linked — set a provider key in the MCP
          server to go live. Nothing here is connected yet.
        </p>

        <section className="ab-panel" aria-label="Ask the brain">
          <h2><Send size={14} aria-hidden="true" /> Ask the brain</h2>
          <p className="ab-note">Type a task and the brain seats all twenty-four minds on it — no keys needed to plan the council. Paste each seat&apos;s prompt into its app, then file the answers back.</p>
          <form onSubmit={askBrain}>
            <input
              type="text"
              className="ab-task"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="Ask the brain… e.g. research the best graffiti supply drop"
              aria-label="Task for the brain"
            />
            <button type="submit" className="ab-ask" disabled={!task.trim()}>
              <Send size={14} aria-hidden="true" /> Ask the brain
            </button>
          </form>
          {route && (
            <div className="ab-route">
              <p><b>Best: {route.provider.name}</b> — {route.provider.purpose}</p>
              <p><b>Runner-up: {route.runnerUp.name}</b> — {route.runnerUp.purpose}</p>
              <p><b>Third: {route.third.name}</b> — {route.third.purpose}</p>
              <ul>
                {route.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
          )}

          {council && (
            <div className="ab-council">
              <div className="ab-answer">
                <h3><Sparkles size={14} aria-hidden="true" /> The answer</h3>
                <p className="ab-note">
                  Council <code>{council.councilId}</code> · kind: {council.kind} ·
                  lead: {council.lead.name}. Copy the synthesis prompt, paste each seat&apos;s
                  prompt into its app, and file every answer back with{" "}
                  <code>brain_send</code>, subject <code>{council.councilId}</code>, into{" "}
                  <code>mcp-server/brain-inbox.jsonl</code> — then the lead synthesizes
                  them into one final answer.
                </p>
                {council.openQuestions.length > 0 && (
                  <ul className="ab-openq">
                    {council.openQuestions.map((question) => <li key={question}>{question}</li>)}
                  </ul>
                )}
                <pre className="ab-synth" aria-label="Synthesis prompt">{council.synthesisPrompt}</pre>
                <button
                  type="button"
                  className="ab-copy"
                  onClick={() => void copyText(council.synthesisPrompt, "synthesis")}
                >
                  {copied === "synthesis" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  {copied === "synthesis" ? "Copied" : "Copy synthesis prompt"}
                </button>
              </div>

              <div className="ab-seats">
                <h3><Users size={14} aria-hidden="true" /> The twenty-four seats</h3>
                <div className="ab-seat-grid">
                  {council.seats.map((seat) => {
                    const Icon = PROVIDER_ICONS[seat.provider.id] ?? Brain;
                    const isTop = seat.seat <= 3;
                    const copyKey = `seat-${seat.seat}`;
                    return (
                      <article className={`ab-seat${isTop ? " ab-seat-lead" : ""}`} key={seat.seat}>
                        <header>
                          <Icon size={16} aria-hidden="true" />
                          <strong>{seat.provider.name}</strong>
                          <span className="ab-seat-num">Seat {seat.seat}</span>
                          <span className="ab-pill">Needs paste</span>
                        </header>
                        <p className="ab-seat-role">{seat.role}</p>
                        <p className="ab-seat-job">{seat.job}</p>
                        <pre className="ab-seat-prompt" aria-label={`Prompt for ${seat.provider.name}`}>{seat.prompt}</pre>
                        <div className="ab-seat-actions">
                          <button
                            type="button"
                            className="ab-copy"
                            onClick={() => void copyText(seat.prompt, copyKey)}
                          >
                            {copied === copyKey ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                            {copied === copyKey ? "Copied" : "Copy prompt"}
                          </button>
                          {seat.website ? (
                            <a className="ab-site" href={seat.website} target="_blank" rel="noreferrer">
                              Open {seat.provider.name} <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="ab-site ab-site-none">Open the app — no website</span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="ab-panel" aria-label="What the brain learned">
          <h2><Lightbulb size={14} aria-hidden="true" /> What the brain learned</h2>
          {learned.bestByKind.length === 0 && learned.lessons.length === 0 ? (
            <p className="ab-note">Nothing learned yet — run a council, then file feedback with brain_feedback and the brain gets sharper.</p>
          ) : (
            <>
              {learned.bestByKind.length > 0 && (
                <ul className="ab-learned">
                  {learned.bestByKind.map((entry) => (
                    <li key={entry.kind}>
                      Most trusted for {entry.kind}: <b>{entry.name}</b> (+{entry.net})
                    </li>
                  ))}
                </ul>
              )}
              {learned.lessons.length > 0 && (
                <ul className="ab-lessons">
                  {learned.lessons.map((lesson, i) => <li key={`${i}-${lesson}`}>{lesson}</li>)}
                </ul>
              )}
            </>
          )}
        </section>

        <section className="ab-panel" aria-label="Providers">
          <h2><Brain size={14} aria-hidden="true" /> The twenty-four minds</h2>
          <div className="ab-grid">
            {BRAIN_PROVIDERS.map((provider) => {
              const Icon = PROVIDER_ICONS[provider.id] ?? Brain;
              return (
                <article className="ab-card" key={provider.id}>
                  <header>
                    <Icon size={17} aria-hidden="true" />
                    <strong>{provider.name}</strong>
                    <span className="ab-pill">Not linked yet</span>
                  </header>
                  <p>{provider.purpose}</p>
                  <p className="ab-best">Best for: {provider.bestFor.join(" · ")}</p>
                  <p className="ab-link">Link with <code>{provider.linkMethod}</code></p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="ab-panel" aria-label="Provider inbox">
          <h2><Inbox size={14} aria-hidden="true" /> Providers talk to each other</h2>
          <p className="ab-note">
            Minds pass work to each other through the MCP server, not through this panel.
            Every message is appended to <code>mcp-server/brain-inbox.jsonl</code> — nothing
            is deleted, so any provider can pick up where another left off.
          </p>
          <pre className="ab-example" aria-label="Example inbox message">{INBOX_EXAMPLE}</pre>
        </section>

        <section className="ab-panel" aria-label="App controls">
          <h2><Brain size={14} aria-hidden="true" /> App controls</h2>
          <p className="ab-note">
            These are the cockpit&apos;s own controls. PAUSE ALL uses its two-step confirm —
            first press arms it, second press fires it. Tab buttons open that deck tab.
          </p>
          <div className="ab-stop">{stop}</div>
          <div className="ab-tabs">
            {BRAIN_TABS.map((id, i) => (
              <button type="button" key={id} onClick={() => onGo(id)}>
                {deckLabels[i]}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
