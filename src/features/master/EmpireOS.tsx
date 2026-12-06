import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  Activity, Bot, Calculator, Coins, Cpu, Crown, Database, Globe, Infinity as InfinityIcon,
  Layers, LayoutGrid, ListChecks, Network, Radio, Scale, ShieldCheck, Sparkles, Target, TrendingUp, TriangleAlert,
  Wallet, Workflow, X, Zap,
} from "lucide-react";
import { useConsole, lanes, type Job, type JobEvent } from "./store";
import { useHedgeData, hedgeChartSymbols, hedgeRanges, type HedgeChartSymbol, type HedgeRange } from "../hedge/useHedgeData";
import { summarizePortfolio } from "../hedge/model";
import "./empire.css";

/* RISE — BLACK EMPIRE: IMMORTAL OS.
   Every figure here is read from the cockpit's own readbacks (console snapshot, job events,
   merchant reputation, Binance.US account, public market prices). A panel with no source shows
   a dash and says so; nothing is estimated, projected or copied from reference images. */

const DAY = 86_400_000;
const C = {
  gold: "#e8d3a2", blue: "#1fa3b8", green: "#9dff2e", uv: "#8b3dff", red: "#d1162b", chrome: "#c9d1d6", dim: "#6f777c",
};
const usd = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? "—"
    : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
const count = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-US"));
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : `${n.toFixed(1)}%`);
const fee = (j: Job) => (j.feeAtomic ?? 0) / 1e6;
const amount = (j: Job) => (j.amountAtomic ?? 0) / 1e6;
const stageOrder = ["funded", "executing", "verified", "settled"] as const;
const rangeMs = { "1D": DAY, "1W": 7 * DAY, "1M": 30 * DAY, "3M": 90 * DAY, "1Y": 365 * DAY, ALL: Infinity } as const;
type Range = keyof typeof rangeMs;

type Tracked = { job: Job; at: number; states: Set<string> };

function derive(events: JobEvent[], now: number, range: Range) {
  const latest = new Map<string, Tracked>();
  for (const e of events) { // newest first: the first row per job is its current state
    const at = Date.parse(e.at);
    const cur = latest.get(e.job.id);
    if (!cur) latest.set(e.job.id, { job: e.job, at, states: new Set([e.job.state]) });
    else cur.states.add(e.job.state);
  }
  const jobs = [...latest.values()];
  const settled = jobs.filter(t => t.job.state === "settled").sort((a, b) => a.at - b.at);
  const start = range === "ALL" ? Math.min(now - DAY, settled[0]?.at ?? now - 30 * DAY) : now - rangeMs[range];
  const inRange = (t: Tracked) => t.at >= start && t.at <= now;
  const buckets = 24;
  const step = (now - start) / buckets;
  let running = settled.filter(t => t.at < start).reduce((s, t) => s + fee(t.job), 0);
  const curve: number[] = [];
  for (let i = 1; i <= buckets; i++) {
    const end = start + step * i;
    running += settled.filter(t => t.at >= end - step && t.at < end + (i === buckets ? 1 : 0)).reduce((s, t) => s + fee(t.job), 0);
    curve.push(running);
  }
  const days = (n: number, pick: (t: Tracked) => number, only: (t: Tracked) => boolean) =>
    Array.from({ length: n }, (_, i) => {
      const lo = now - (n - i) * DAY, hi = lo + DAY;
      return jobs.filter(t => only(t) && t.at >= lo && t.at < hi).reduce((s, t) => s + pick(t), 0);
    });
  const isSettled = (t: Tracked) => t.job.state === "settled";
  const isFailed = (t: Tracked) => t.job.state === "failed";
  const finished = jobs.filter(t => ["settled", "failed", "rejected"].includes(t.job.state));
  const latencies = settled.filter(inRange).map(t => t.job.latencyMs).filter((v): v is number => typeof v === "number");
  const reached = (t: Tracked) => Math.max(-1, ...[...t.states].map(s => stageOrder.indexOf(s as typeof stageOrder[number])));
  const byState = new Map<string, number>();
  jobs.forEach(t => byState.set(t.job.state, (byState.get(t.job.state) ?? 0) + 1));
  const endpoints = new Map<string, { fee: number; weeks: number[] }>();
  settled.forEach(t => {
    const key = t.job.endpoint ?? "unknown";
    const row = endpoints.get(key) ?? { fee: 0, weeks: [0, 0, 0, 0, 0, 0] };
    row.fee += fee(t.job);
    const week = Math.floor((now - t.at) / (7 * DAY));
    if (week >= 0 && week < 6) row.weeks[5 - week] += 1;
    endpoints.set(key, row);
  });
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now);
    d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - (5 - i));
    const next = new Date(d); next.setMonth(d.getMonth() + 1);
    return {
      label: d.toLocaleString("en-US", { month: "short" }),
      value: settled.filter(t => t.at >= d.getTime() && t.at < next.getTime()).reduce((s, t) => s + fee(t.job), 0),
    };
  });
  return {
    jobs,
    totalFee: settled.reduce((s, t) => s + fee(t.job), 0),
    rangeFee: settled.filter(inRange).reduce((s, t) => s + fee(t.job), 0),
    rangeSettled: settled.filter(inRange).length,
    rangeFailed: jobs.filter(t => isFailed(t) && inRange(t)).length,
    curve,
    hasCurve: settled.length > 0,
    avgLatency: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null,
    sparkSettled: days(14, () => 1, isSettled),
    sparkFee: days(14, t => fee(t.job), isSettled),
    sparkFailed: days(14, () => 1, isFailed),
    inflow: days(14, t => fee(t.job), isSettled),
    outflow: days(14, t => (t.job.refundHash ? amount(t.job) : 0), isFailed),
    executing: jobs.filter(t => t.job.state === "executing").length,
    settleRate: finished.length ? (finished.filter(isSettled).length / finished.length) * 100 : null,
    byState,
    funnel: [
      { label: "Received", value: jobs.length },
      ...stageOrder.map((s, i) => ({ label: s[0].toUpperCase() + s.slice(1), value: jobs.filter(t => reached(t) >= i).length })),
    ],
    buyers: new Set(jobs.map(t => t.job.buyerWallet ?? t.job.buyerId).filter(Boolean)).size,
    sellers: new Set(jobs.map(t => t.job.sellerAgentId).filter(Boolean)).size,
    lost: jobs.filter(t => ["failed", "rejected", "disputed"].includes(t.job.state)).length,
    endpoints: [...endpoints.entries()].sort((a, b) => b[1].fee - a[1].fee),
    months,
  };
}

/* ---------- small SVG instruments ---------- */
function Spark({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(...values, 0);
  if (max <= 0) return <svg className="em-spark" viewBox="0 0 100 28" aria-hidden="true"><line x1="0" y1="26" x2="100" y2="26" stroke={C.dim} strokeDasharray="2 3" /></svg>;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${26 - (v / max) * 22}`).join(" ");
  return <svg className="em-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
    <polyline points={`0,28 ${pts} 100,28`} fill={color} opacity=".14" /><polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
  </svg>;
}
function Area({ values, color, label, format }: { values: number[]; color: string; label: string; format: (n: number) => string }) {
  const id = "em-a" + useId().replace(/:/g, "");
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || Math.max(1, Math.abs(max));
  const y = (v: number) => 180 - ((v - min) / span) * 160;
  const pts = values.map((v, i) => `${70 + (i / (values.length - 1)) * 526},${y(v)}`).join(" ");
  const last = values[values.length - 1];
  return <svg className="em-area" viewBox="0 0 600 200" role="img" aria-label={label}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".42" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
    {[0, 1, 2].map(i => { const v = min + (span * i) / 2; return <g key={i}><line x1="70" x2="596" y1={y(v)} y2={y(v)} className="em-gridline" /><text x="64" y={y(v) + 4} className="em-axis" textAnchor="end">{format(v)}</text></g>; })}
    <polygon points={`70,180 ${pts} 596,180`} fill={`url(#${id})`} />
    <polyline points={pts} fill="none" stroke={color} strokeWidth="2.4" style={{ filter: `drop-shadow(0 0 6px ${color})` }} />
    <circle cx="596" cy={y(last)} r="4.5" fill={color} />
  </svg>;
}
type Part = { label: string; value: number; color: string };
function Donut({ parts, center, label }: { parts: Part[]; center: ReactNode; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  let offset = 0;
  return <div className="em-donut-wrap">
    <svg className="em-donut" viewBox="0 0 120 120" role="img" aria-label={label}>
      <circle cx="60" cy="60" r="46" className="em-donut-track" />
      {total > 0 && parts.filter(p => p.value > 0).map(p => {
        const len = (p.value / total) * 289;
        const el = <circle key={p.label} cx="60" cy="60" r="46" fill="none" stroke={p.color} strokeWidth="14"
          strokeDasharray={`${Math.max(0, len - 2)} 289`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />;
        offset += len;
        return el;
      })}
    </svg>
    <div className="em-donut-center">{center}</div>
  </div>;
}
function Ring({ value, color, children, label }: { value: number | null; color: string; children: ReactNode; label: string }) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  return <div className="em-ring" role="img" aria-label={label}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="50" className="em-donut-track" strokeWidth="9" />
      {v > 0 && <circle cx="60" cy="60" r="50" fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${v * 314} 314`}
        transform="rotate(-210 60 60)" style={{ filter: `drop-shadow(0 0 6px ${color})` }} />}
    </svg>
    <div>{children}</div>
  </div>;
}
function Panel({ id, title, icon, note, wide, tall, children }: { id?: string; title: string; icon: ReactNode; note?: string; wide?: boolean; tall?: boolean; children: ReactNode }) {
  return <section id={id} className={"em-panel" + (wide ? " em-wide" : "") + (tall ? " em-tall" : "")}>
    <header><span>{icon}<h3>{title}</h3></span>{note && <small>{note}</small>}</header>
    {children}
  </section>;
}
const Empty = ({ children }: { children: ReactNode }) => <p className="em-empty">{children}</p>;

/* Chrome cyber-sigil corner ornament (original drawing). */
function Sigil({ corner }: { corner: "tl" | "tr" | "bl" | "br" }) {
  const id = "em-s" + useId().replace(/:/g, "");
  return <svg className={"em-sigil em-sigil-" + corner} viewBox="0 0 220 220" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stopColor="#ffffff" /><stop offset=".35" stopColor="#8d979e" /><stop offset=".5" stopColor="#f4f7f9" /><stop offset=".75" stopColor="#5d666c" /><stop offset="1" stopColor="#dfe5e8" />
    </linearGradient></defs>
    <g fill="none" stroke={`url(#${id})`} strokeLinecap="round">
      <path d="M8 212 C 10 120, 40 60, 120 30 S 200 10, 214 6" strokeWidth="3.2" />
      <path d="M8 160 C 30 110, 60 90, 96 84 C 70 70, 52 46, 50 10" strokeWidth="2.4" />
      <path d="M30 210 C 40 170, 66 140, 110 128 C 90 150, 84 176, 92 206" strokeWidth="1.8" />
      <path d="M120 30 L 150 2 M 96 84 L 132 70 M 60 120 L 26 104 M 110 128 L 140 150 M 50 10 L 66 34" strokeWidth="1.6" />
      <ellipse cx="62" cy="64" rx="20" ry="11" transform="rotate(-40 62 64)" strokeWidth="2" />
      <ellipse cx="62" cy="64" rx="8" ry="4" transform="rotate(-40 62 64)" strokeWidth="1.4" />
    </g>
  </svg>;
}

const engines = [
  "AI freelancing", "Coding bounties", "Graphic design", "Data labeling", "Virtual assistance", "Digital marketing",
  "Video editing", "Print on demand", "Digital downloads", "Art licensing", "Affiliate revenue", "E-commerce",
  "App development", "SaaS products", "API services", "Crypto research", "Dividend tracking", "Energy markets",
  "Real estate intelligence", "Global capital flows",
];
const researchOnly = new Set(["Crypto research", "Dividend tracking", "Energy markets", "Real estate intelligence", "Global capital flows"]);
const stack = {
  models: ["Claude", "ChatGPT", "Gemini", "Grok", "DeepSeek", "Perplexity", "Dot"],
  infra: ["GitHub", "Supabase", "Cloudflare"],
};

export default function EmpireOS({ onClose }: { onClose: () => void }) {
  const s = useConsole(), snap = s.stale ? null : s.snapshot;
  const [range, setRange] = useState<Range>("1M");
  const [symbol, setSymbol] = useState<HedgeChartSymbol>("BTCUSD");
  const [mRange, setMRange] = useState<HedgeRange>("30D");
  const [filter, setFilter] = useState<"all" | "verified" | "unavailable" | "research">("all");
  const [calc, setCalc] = useState({ price: "100", dividend: "4", portfolio: "1000" });
  const { account, quotes, market } = useHedgeData(symbol, mRange);
  const now = snap ? Date.parse(snap.asOf) : Date.now();
  const d = useMemo(() => derive(s.events, now, range), [s.events, now, range]);
  const portfolio = useMemo(() => summarizePortfolio(account.data?.balances ?? null, quotes.data?.marks ?? []), [account.data, quotes.data]);
  const agents = snap?.agents ?? [];
  const alerts = snap?.alerts ?? [];
  const house = snap?.house;
  const rep = s.reputation;
  const gross = rep ? Number(rep.grossUsdcAtomic) / 1e6 : null;
  const reserveJobs = house?.reserveAtomic != null && house.tableLimitAtomic ? house.reserveAtomic / house.tableLimitAtomic : null;
  const lanesRunning = snap ? lanes.filter(l => snap.lanes[l]?.state === "running").length : null;
  const markets = market.data?.symbol === symbol ? market.data.points : [];
  const markOf = (asset: string) => quotes.data?.marks.find(m => m.asset === asset)?.priceUsd ?? null;
  const holdings = portfolio.positions.filter(p => p.valueUsd != null).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  const holdingColors = [C.gold, C.blue, C.green, C.uv, C.chrome, "#c98d5a"];
  const statePalette: Record<string, string> = { settled: C.green, executing: C.uv, verified: C.blue, funded: C.gold, failed: C.red, rejected: "#7a1020", disputed: "#ff6a3d" };
  const engineRows = engines.map(name => {
    const live = name === "API services" && rep && rep.verifiedCalls > 0;
    const kind = researchOnly.has(name) ? "research" : live ? "verified" : "unavailable";
    return { name, kind, value: live ? usd(gross) : "—", note: kind === "research" ? "Research only" : live ? `${count(rep?.verifiedCalls)} verified paid calls` : "Verified earnings unavailable" };
  });
  const yieldPct = Number(calc.price) > 0 ? (Number(calc.dividend) / Number(calc.price)) * 100 : null;
  const annual = yieldPct != null && Number(calc.portfolio) >= 0 ? (Number(calc.portfolio) * yieldPct) / 100 : null;
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const nav: [string, string, ReactNode][] = [
    ["em-overview", "Overview", <LayoutGrid key="o" />], ["em-markets", "Markets", <TrendingUp key="m" />],
    ["em-flow", "Flow", <Workflow key="f" />], ["em-engines", "Engines", <Zap key="e" />],
    ["em-fleet", "Fleet", <Bot key="b" />], ["em-research", "Research", <Scale key="r" />],
  ];
  const objectives = [
    { label: "First verified paid call", done: d.rangeSettled > 0 || d.totalFee > 0 || (rep?.verifiedCalls ?? 0) > 0, progress: null as number | null },
    { label: "First $100 in settled fees", done: d.totalFee >= 100, progress: Math.min(1, d.totalFee / 100) },
    { label: "100 agents registered", done: agents.length >= 100, progress: snap ? Math.min(1, agents.length / 100) : null },
    { label: "Base escrow bound", done: !!snap?.escrowAddress, progress: null },
    { label: "All four lanes running", done: lanesRunning === 4, progress: lanesRunning == null ? null : lanesRunning / 4 },
  ];
  const lit = (ok: boolean | null) => <i className={"em-led " + (ok == null ? "em-led-off" : ok ? "em-led-on" : "em-led-bad")} aria-hidden="true" />;

  return (
    <div className="em" role="dialog" aria-modal="true" aria-label="Black Empire OS">
      <svg className="em-circuit" aria-hidden="true">
        <defs>
          <pattern id="em-trace" width="160" height="160" patternUnits="userSpaceOnUse">
            <path d="M0 40 H40 L60 20 H110 M80 20 V0 M20 160 V110 L40 90 H90 L110 110 V160 M110 110 H160 M130 0 V50 L150 70 H160 M0 130 H30"
              fill="none" stroke="currentColor" strokeWidth="1.2" />
            <circle cx="40" cy="40" r="3" fill="currentColor" /><circle cx="90" cy="90" r="3" fill="currentColor" /><circle cx="130" cy="50" r="2.4" fill="currentColor" /><circle cx="30" cy="130" r="2.4" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#em-trace)" />
      </svg>
      <div className="em-frame" aria-hidden="true"><Sigil corner="tl" /><Sigil corner="tr" /><Sigil corner="bl" /><Sigil corner="br" /></div>

      <nav className="em-side" aria-label="Empire sections">
        <Crown className="em-crown" aria-hidden="true" />
        {nav.map(([id, label, icon]) => <button key={id} type="button" onClick={() => go(id)}>{icon}<span>{label}</span></button>)}
        <blockquote>Verified, or it didn't happen.</blockquote>
      </nav>

      <main className="em-main">
        <header className="em-head" id="em-overview">
          <div className="em-title">
            <Sparkles className="em-star em-star-a" aria-hidden="true" /><Sparkles className="em-star em-star-b" aria-hidden="true" />
            <p>RISE · BLACK EMPIRE</p>
            <h2>IMMORTAL OS</h2>
            <small>Every number below is read from your own systems. A dash means no source yet.</small>
          </div>
          <svg className="em-globe" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="44" /><ellipse cx="50" cy="50" rx="20" ry="44" /><ellipse cx="50" cy="50" rx="36" ry="44" />
            <line x1="6" y1="50" x2="94" y2="50" /><ellipse cx="50" cy="50" rx="44" ry="18" /><ellipse cx="50" cy="50" rx="44" ry="34" />
          </svg>
          <div className="em-status-pill">{lit(snap ? true : false)}<span>{snap ? "Readback live" : "Readback unavailable"}</span><b>{snap ? new Date(snap.asOf).toLocaleTimeString("en-GB") : "—"}</b></div>
          <button type="button" className="em-close" onClick={onClose} aria-label="Close Empire OS"><X /></button>
        </header>

        <div className="em-grid">
          {/* Portfolio hero (Wealthly / Portfolio / Neural profit cards) */}
          <Panel title="Settled revenue" icon={<Coins />} note="Fees from settled jobs · USDC" wide>
            <div className="em-hero">
              <div>
                <strong className="em-gold em-big">{usd(d.totalFee)}</strong>
                <p className="em-delta">{d.rangeFee > 0 ? "▲ " : ""}{usd(d.rangeFee)} <span>in {range === "ALL" ? "all time" : "the last " + range}</span></p>
              </div>
              <div className="em-pills" role="group" aria-label="Revenue range">
                {(Object.keys(rangeMs) as Range[]).map(r => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
              </div>
            </div>
            {d.hasCurve ? <Area values={d.curve} color={C.gold} label="Cumulative settled fee revenue" format={n => "$" + n.toFixed(n < 10 ? 2 : 0)} />
              : <Empty>No settled fees yet. The curve draws itself from your first settled job.</Empty>}
            <div className="em-twin">
              <div><Wallet aria-hidden="true" /><span>Marked spot · Binance.US<b>{portfolio.balanceAvailable ? usd(portfolio.knownValueUsd) : "—"}</b></span></div>
              <div className="em-twin-gain"><ShieldCheck aria-hidden="true" /><span>Verified merchant gross<b>{usd(gross)}</b></span><small>{rep ? `${count(rep.verifiedCalls)} calls · ${count(rep.uniqueBuyerWallets)} buyers` : "No readback"}</small></div>
            </div>
          </Panel>

          {/* KPI tiles with sparklines (ServiceFlow / green dashboards) */}
          <div className="em-kpis">
            {[
              { label: "Settled jobs", value: count(d.rangeSettled), spark: d.sparkSettled, color: C.green, foot: `in ${range}` },
              { label: "Fee revenue", value: usd(d.rangeFee), spark: d.sparkFee, color: C.gold, foot: "settled, USDC" },
              { label: "Failed jobs", value: count(d.rangeFailed), spark: d.sparkFailed, color: C.red, foot: `in ${range}` },
              { label: "Avg latency", value: d.avgLatency == null ? "—" : Math.round(d.avgLatency) + " ms", spark: null, color: C.blue, foot: "settled jobs" },
              { label: "Executing now", value: count(snap ? d.executing : null), spark: null, color: C.uv, foot: `${count(snap ? agents.filter(a => !a.paused).length : null)} agents active` },
            ].map(k => <div key={k.label} className="em-kpi" style={{ "--c": k.color } as CSSProperties}>
              <label>{k.label}</label><strong>{k.value}</strong>{k.spark ? <Spark values={k.spark} color={k.color} /> : <span className="em-spark-none" />}<small>{k.foot}</small>
            </div>)}
          </div>

          {/* Gauges (financial health / risk / performance ring) */}
          <Panel title="System health" icon={<Activity />} note="From finished jobs and house reserve">
            <div className="em-rings">
              <Ring value={d.settleRate == null ? null : d.settleRate / 100} color={C.green} label="Settle rate">
                <strong>{pct(d.settleRate)}</strong><small>Settle rate</small></Ring>
              <Ring value={reserveJobs == null ? null : reserveJobs / 20} color={reserveJobs != null && reserveJobs < 20 ? C.red : C.blue} label="Reserve coverage">
                <strong>{reserveJobs == null ? "—" : Math.floor(reserveJobs)}</strong><small>Max jobs covered · goal 20</small></Ring>
            </div>
          </Panel>

          {/* Job status donut (allocation / job status distribution) */}
          <Panel title="Job status" icon={<Target />} note="Current state of every job">
            <div className="em-split">
              <Donut label="Jobs by status" parts={[...d.byState.entries()].map(([k, v]) => ({ label: k, value: v, color: statePalette[k] ?? C.chrome }))}
                center={<><strong>{count(d.jobs.length)}</strong><small>Total jobs</small></>} />
              <ul className="em-legend">{d.byState.size ? [...d.byState.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) =>
                <li key={k}><i style={{ background: statePalette[k] ?? C.chrome }} />{k}<b>{d.jobs.length ? Math.round((v / d.jobs.length) * 100) : 0}%</b></li>)
                : <li className="em-muted">No jobs recorded</li>}</ul>
            </div>
          </Panel>

          {/* Markets: exchange-rate style tabs + area chart (Hedging overview / Portfolio) */}
          <Panel id="em-markets" title="Market price history" icon={<TrendingUp />} note="Public Binance.US daily closes · not portfolio performance" wide>
            <div className="em-tabs-row">
              <div className="em-tabs" role="group" aria-label="Market">{hedgeChartSymbols.map(sym =>
                <button key={sym} type="button" aria-pressed={symbol === sym} onClick={() => setSymbol(sym)}>{sym.replace("USD", " / USD")}</button>)}</div>
              <div className="em-pills" role="group" aria-label="History range">{hedgeRanges.map(r =>
                <button key={r} type="button" aria-pressed={mRange === r} onClick={() => setMRange(r)}>{r}</button>)}</div>
            </div>
            {markets.length > 1 ? <Area values={markets.map(p => p.price)} color={C.blue} label={symbol + " daily closes"} format={n => "$" + Math.round(n).toLocaleString("en-US")} />
              : <Empty>{market.status === "loading" ? "Loading market history…" : market.error ?? "Market history unavailable."}</Empty>}
          </Panel>

          {/* Global watchlist / market indices */}
          <Panel title="Global watchlist" icon={<Globe />} note={quotes.data ? "USD marks · " + new Date(quotes.data.asOf).toLocaleTimeString("en-GB") : "Public quotes"}>
            <ul className="em-watch">{["BTC", "ETH", "SOL", ...holdings.map(h => h.asset).filter(a => !["BTC", "ETH", "SOL"].includes(a))].slice(0, 6).map(asset =>
              <li key={asset}><span className="em-ticker">{asset}</span><b>{usd(markOf(asset), markOf(asset) != null && markOf(asset)! < 10 ? 4 : 2)}</b></li>)}</ul>
          </Panel>

          {/* Holdings + allocation (Wealthly top holdings / Portfolio holdings) */}
          <Panel title="Holdings" icon={<Wallet />} note={portfolio.balanceAvailable ? "Binance.US spot account" : "Account unavailable"}>
            {holdings.length ? <div className="em-split">
              <Donut label="Holdings allocation" parts={holdings.slice(0, 6).map((h, i) => ({ label: h.asset, value: h.valueUsd ?? 0, color: holdingColors[i] }))}
                center={<><strong className="em-gold">{usd(portfolio.knownValueUsd, 0)}</strong><small>Marked</small></>} />
              <ul className="em-legend">{holdings.slice(0, 6).map((h, i) => <li key={h.asset}><i style={{ background: holdingColors[i] }} />{h.asset}<b>{usd(h.valueUsd)}</b></li>)}</ul>
            </div> : <Empty>{account.status === "loading" ? "Reading account…" : "No marked holdings to show."}</Empty>}
            {portfolio.unpricedAssets.length > 0 && <p className="em-note">{portfolio.unpricedAssets.length} unpriced · excluded</p>}
          </Panel>

          {/* Money flow + funnel (ChatGPT spec / pipeline breakdown / capital flow) */}
          <Panel id="em-flow" title="Money flow" icon={<Workflow />} note="Where paid work comes from and where it settles" wide>
            <div className="em-flow">
              {[
                { label: "Buyers", value: d.buyers, color: C.blue },
                { label: "Agents", value: d.sellers, color: C.green },
                { label: "Completed", value: d.funnel[3]?.value ?? 0, color: C.uv },
                { label: "Settled payments", value: d.funnel[4]?.value ?? 0, color: C.gold },
              ].map((n, i, all) => <div key={n.label} className="em-flow-node" style={{ "--c": n.color } as CSSProperties}>
                <strong>{count(n.value)}</strong><small>{n.label}</small>
                {i < all.length - 1 && <i className="em-flow-arrow" aria-hidden="true" />}
              </div>)}
              <div className="em-flow-lost"><strong>{count(d.lost)}</strong><small>Failed, rejected or disputed</small></div>
            </div>
            <div className="em-funnel" aria-label="Job funnel">{d.funnel.map((f, i) => {
              const top = d.funnel[0].value || 1;
              return <div key={f.label} style={{ "--w": `${Math.max(18, (f.value / top) * 100)}%`, "--i": i } as CSSProperties}>
                <span>{f.label}</span><b>{count(f.value)}</b>
              </div>;
            })}</div>
          </Panel>

          {/* Cash flow command (inflow / outflow bars) */}
          <Panel title="Cash flow · 14 days" icon={<Coins />} note="Inflow = settled fees · outflow = auto-refunds">
            {d.inflow.some(v => v > 0) || d.outflow.some(v => v > 0) ? <div className="em-cash" aria-label="Daily inflow and outflow">{d.inflow.map((v, i) => {
              const max = Math.max(...d.inflow, ...d.outflow, 0.000001);
              return <div key={i}><i className="em-in" style={{ height: `${(v / max) * 100}%` }} /><i className="em-out" style={{ height: `${(d.outflow[i] / max) * 100}%` }} /></div>;
            })}</div> : <Empty>No inflow or refunds in the last 14 days.</Empty>}
            <div className="em-cash-sum"><span>In <b className="em-gold">{usd(d.inflow.reduce((a, b) => a + b, 0))}</b></span><span>Out <b className="em-red">{usd(d.outflow.reduce((a, b) => a + b, 0))}</b></span></div>
          </Panel>

          {/* Profitability matrix (endpoint × week heatmap) */}
          <Panel title="Profitability matrix" icon={<LayoutGrid />} note="Settled jobs per endpoint, last 6 weeks">
            {d.endpoints.length ? <div className="em-heat">{d.endpoints.slice(0, 5).map(([name, row]) => {
              const max = Math.max(...d.endpoints.flatMap(([, r]) => r.weeks), 1);
              return <div key={name} className="em-heat-row"><span>{name}</span>{row.weeks.map((w, i) =>
                <i key={i} title={`${w} settled`} style={{ opacity: 0.12 + (w / max) * 0.88 }} />)}</div>;
            })}<div className="em-heat-row em-heat-axis"><span /> {["-5w", "-4w", "-3w", "-2w", "-1w", "now"].map(l => <small key={l}>{l}</small>)}</div></div>
              : <Empty>No settled jobs to map yet.</Empty>}
          </Panel>

          {/* Revenue by endpoint (sector exposure / top service types / revenue streams) */}
          <Panel title="Revenue by endpoint" icon={<Layers />} note="Settled fee share">
            {d.endpoints.length ? <ul className="em-bars">{d.endpoints.slice(0, 6).map(([name, row]) =>
              <li key={name}><span>{name}</span><i style={{ "--w": `${d.totalFee ? (row.fee / d.totalFee) * 100 : 0}%` } as CSSProperties} /><b>{usd(row.fee)}</b></li>)}</ul>
              : <Empty>No revenue streams yet.</Empty>}
          </Panel>

          {/* Monthly performance bars */}
          <Panel title="Performance overview" icon={<TrendingUp />} note="Settled fees by month">
            <div className="em-months">{d.months.map(m => {
              const max = Math.max(...d.months.map(x => x.value), 0.000001);
              return <div key={m.label}><i style={{ height: `${Math.max(2, (m.value / max) * 100)}%` }} title={usd(m.value)} /><small>{m.label}</small></div>;
            })}</div>
          </Panel>

          {/* 20 engines opportunity matrix (ChatGPT spec + Online Income Methods 2026) */}
          <Panel id="em-engines" title="Empire · 20 engines" icon={<Zap />} note="Opportunity matrix · no earnings claimed" wide>
            <div className="em-pills em-filter" role="group" aria-label="Engine filter">
              {(["all", "verified", "unavailable", "research"] as const).map(f =>
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>{{ all: "All", verified: "Verified", unavailable: "No source", research: "Research only" }[f]}</button>)}
            </div>
            <ol className="em-engines">{engineRows.map((e, i) => (filter === "all" || filter === e.kind) &&
              <li key={e.name} className={"em-engine em-engine-" + e.kind}>
                <span className="em-engine-n">{String(i + 1).padStart(2, "0")}</span><strong>{e.name}</strong><b>{e.value}</b><small>{e.note}</small>
              </li>)}</ol>
          </Panel>

          {/* AutoCash loop (energy "revenue machine" loop) */}
          <Panel title="AutoCash loop" icon={<InfinityIcon />} note="Opportunity to sale to learning">
            <ol className="em-loop">{[
              ["Opportunity", null], ["Offer", null], ["Lead", null], ["Sale", d.funnel[4]?.value ?? 0], ["Learn", null],
            ].map(([label, v]) => <li key={label as string}><strong>{label}</strong><b>{v == null ? "—" : count(v as number)}</b><small>{v == null ? "No source yet" : "Settled jobs"}</small></li>)}</ol>
          </Panel>

          {/* Wealth formula (Dubai) */}
          <Panel title="Empire formula" icon={<Cpu />} note="What has to be true for revenue" wide>
            <div className="em-formula">
              {[
                { label: "Agents", value: count(snap ? agents.length : null), ok: snap ? agents.length > 0 : null },
                { label: "Escrow", value: snap?.escrowAddress ? "Bound" : snap ? "Unbound" : "—", ok: snap ? !!snap.escrowAddress : null },
                { label: "Verifier", value: count(d.byState.get("verified") ?? 0), ok: (d.funnel[3]?.value ?? 0) > 0 },
                { label: "Settlement", value: snap?.lanes.settlement?.state ?? "—", ok: snap ? snap.lanes.settlement?.state === "running" : null },
              ].map((t, i) => <div key={t.label} className="em-term">{i > 0 && <i aria-hidden="true">+</i>}<span>{lit(t.ok)}{t.label}<b>{t.value}</b></span></div>)}
              <div className="em-term em-term-total"><i aria-hidden="true">=</i><span>Revenue<b className="em-gold">{usd(d.totalFee)}</b></span></div>
            </div>
          </Panel>

          {/* Objectives checklist (financial objectives) */}
          <Panel title="Objectives" icon={<ListChecks />} note="Computed from live readback">
            <ul className="em-objectives">{objectives.map(o => <li key={o.label} className={o.done ? "done" : ""}>
              <span>{o.done ? "✓" : "○"}</span>{o.label}
              <b>{o.done ? "Complete" : o.progress == null ? "Open" : Math.round(o.progress * 100) + "%"}</b>
              {o.progress != null && !o.done && <i style={{ "--w": `${o.progress * 100}%` } as CSSProperties} />}
            </li>)}</ul>
          </Panel>

          {/* AI stack (Manus coordinator diagram) */}
          <Panel title="AI stack" icon={<Network />} note="Live only where this app can see it" wide>
            <svg className="em-stack" viewBox="0 0 640 300" role="img" aria-label="AI coordinator architecture: Manus coordinates seven AI models; Bolt executes on GitHub, Supabase and Cloudflare">
              {stack.models.map((m, i) => {
                const a = Math.PI + (i / (stack.models.length - 1)) * Math.PI;
                const x = 320 + Math.cos(a) * 250, y = 112 + Math.sin(a) * 92;
                return <g key={m}><line x1="320" y1="112" x2={x} y2={y} className="em-stack-dash" />
                  <rect x={x - 52} y={y - 15} width="104" height="30" rx="8" className="em-stack-node" /><text x={x} y={y + 5} textAnchor="middle">{m}</text>
                  <circle cx={x + 44} cy={y - 7} r="3.5" className="em-stack-off" /></g>;
              })}
              <line x1="320" y1="112" x2="320" y2="190" className="em-stack-solid" />
              <rect x="242" y="86" width="156" height="52" rx="12" className="em-stack-hub" /><text x="320" y="108" textAnchor="middle" className="em-stack-hub-t">MANUS</text><text x="320" y="126" textAnchor="middle" className="em-stack-sub">AI coordinator</text>
              <rect x="242" y="182" width="156" height="44" rx="10" className="em-stack-node em-stack-bolt" /><text x="320" y="202" textAnchor="middle" className="em-stack-hub-t">BOLT</text><text x="320" y="218" textAnchor="middle" className="em-stack-sub">Execution engine</text>
              <circle cx="388" cy="190" r="4" className="em-stack-on" />
              {stack.infra.map((name, i) => {
                const x = 110 + i * 210;
                const state = name === "Supabase" ? (snap ? "on" : "bad") : "off";
                return <g key={name}><path d={`M320 226 V246 H${x} V258`} className="em-stack-solid" fill="none" />
                  <rect x={x - 70} y="258" width="140" height="32" rx="8" className="em-stack-node" /><text x={x} y="279" textAnchor="middle">{name}</text>
                  <circle cx={x + 60} cy="266" r="3.5" className={"em-stack-" + state} /></g>;
              })}
            </svg>
            <p className="em-note"><i className="em-led em-led-on" /> live readback <i className="em-led em-led-bad" /> unreachable <i className="em-led em-led-off" /> not wired to this app yet</p>
          </Panel>

          {/* Fleet on duty (today's schedule / mission control / agent network) */}
          <Panel id="em-fleet" title="Fleet on duty" icon={<Bot />} note={snap ? `${agents.length} registered` : "No readback"}>
            {agents.length ? <ul className="em-fleet">{agents.slice(0, 8).map(a => <li key={a.id}>
              <span className="em-avatar" style={{ "--c": a.paused ? C.red : a.executing ? C.uv : C.green } as CSSProperties}>{a.name.slice(0, 2).toUpperCase()}</span>
              <span><strong>{a.name}</strong><small>{a.role} · {a.paused ? "paused" : a.executing ? "executing" : "idle"}</small></span>
              <b>{a.lastSeenAt ? new Date(a.lastSeenAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "—"}</b>
            </li>)}</ul> : <Empty>No agents registered.</Empty>}
          </Panel>

          {/* Mission control */}
          <Panel title="Mission control" icon={<Radio />} note="Counts from the console">
            <ul className="em-mission">
              <li><Bot aria-hidden="true" />Agents registered<b>{count(snap ? agents.length : null)}</b><small>{snap ? "online" : "—"}</small></li>
              <li><TriangleAlert aria-hidden="true" />Alerts open<b>{count(snap ? alerts.filter(a => !a.acknowledged_at).length : null)}</b><small>of {count(snap ? alerts.length : null)}</small></li>
              <li><ListChecks aria-hidden="true" />Jobs settled<b>{count(d.funnel[4]?.value ?? 0)}</b><small>all time</small></li>
              <li><Database aria-hidden="true" />Data sources<b>{[!!snap, s.stream, portfolio.balanceAvailable, !!quotes.data, !!rep].filter(Boolean).length} / 5</b><small>connected</small></li>
            </ul>
          </Panel>

          {/* Recent alerts */}
          <Panel title="Recent alerts" icon={<TriangleAlert />} note="Newest first">
            {alerts.length ? <ul className="em-alerts">{alerts.slice(0, 4).map(a => <li key={a.id} className={a.acknowledged_at ? "" : "em-unread"}>
              <span>{a.kind}</span><p>{a.message}</p><small>{new Date(a.created_at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })}</small>
            </li>)}</ul> : <Empty>No alerts.</Empty>}
          </Panel>

          {/* Decision feed / recent operations */}
          <Panel title="Decision feed · recent operations" icon={<Activity />} note="Latest job events" wide>
            {s.events.length ? <table className="em-ops"><thead><tr><th>Time</th><th>Operation</th><th>Target</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>{s.events.slice(0, 8).map(e => <tr key={e.seq}>
                <td>{new Date(e.at).toLocaleTimeString("en-GB")}</td><td>{e.job.id.slice(0, 10)}</td><td>{e.job.endpoint ?? "—"}</td>
                <td>{usd(amount(e.job))}</td><td><span className="em-chip" style={{ "--c": statePalette[e.job.state] ?? C.chrome } as CSSProperties}>{e.job.state}</span></td>
              </tr>)}</tbody></table> : <Empty>No job events recorded.</Empty>}
          </Panel>

          {/* Dividend yield calculator (dividend infographic) */}
          <Panel id="em-research" title="Dividend yield calculator" icon={<Calculator />} note="Research only · zero-spend">
            <div className="em-calc">
              {(["price", "dividend", "portfolio"] as const).map(k => <label key={k}>{{ price: "Share price $", dividend: "Annual dividend $", portfolio: "Amount invested $" }[k]}
                <input inputMode="decimal" value={calc[k]} onChange={e => setCalc(c => ({ ...c, [k]: e.target.value }))} /></label>)}
            </div>
            <div className="em-calc-out">
              <div><small>Yield</small><strong className="em-gold">{pct(yieldPct)}</strong></div>
              <div><small>Per year</small><strong>{usd(annual)}</strong></div>
              <div><small>Per month</small><strong>{usd(annual == null ? null : annual / 12)}</strong></div>
            </div>
          </Panel>

          {/* Reality check (Dubai "hidden risks & hype") */}
          <Panel title="Reality check" icon={<TriangleAlert />} note="Read before you believe a chart">
            <ul className="em-reality">
              <li>Income ranges in reference images are claims, not verified earnings.</li>
              <li>Investment, energy, real-estate and dividend panels are research only: no spending, no orders.</li>
              <li>Nothing on this page is estimated. A dash means the source isn't connected yet.</li>
            </ul>
          </Panel>
        </div>

        {/* Security / connection footer */}
        <footer className="em-foot">
          <span>{lit(s.stream)}Connection<b>{s.stream ? "Realtime" : "Polling"}</b></span>
          <span>{lit(!!snap)}Console<b>{snap ? "Verified" : "Stale"}</b></span>
          <span>{lit(!!quotes.data)}Market<b>{quotes.data ? "Live" : "Unavailable"}</b></span>
          <span>{lit(true)}Session<b>Operator</b></span>
          <span>{lit(true)}Mode<b>Read only</b></span>
        </footer>
      </main>

      <nav className="em-dock" aria-label="Empire sections, mobile">
        {nav.slice(0, 5).map(([id, label, icon]) => <button key={id} type="button" onClick={() => go(id)} aria-label={label}>{icon}</button>)}
        <button type="button" onClick={onClose} aria-label="Close Empire OS"><X /></button>
      </nav>
    </div>
  );
}
