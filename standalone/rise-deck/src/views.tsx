import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity, AudioLines, Bell, BookOpen, Boxes, Braces, CircuitBoard, Cpu,
  Database, Gauge, GitBranch, ListRestart, Radio, ScanLine, ShieldCheck,
  ShoppingBag, Wallet,
} from "lucide-react";
import type { Action, AdapterId, Field, Snapshot, StatusMap, TabSpec } from "./types";
import "./views.css";

const adapterNames: Record<AdapterId, string> = {
  operator: "Operator service",
  base: "Base USDC",
  stripe: "Stripe credits",
  music: "Music provider",
  nft: "Base marketplace",
  publisher: "Publisher",
};

const field = (id: string, label: string, type: Field["type"] = "text", options?: string[]): Field =>
  ({ id, label, type, options });

const action = (
  id: string,
  label: string,
  fields: Field[] = [],
  destructive = false,
  adapter: AdapterId = "operator",
): Action => ({ id, label, fields, destructive, adapter });

const refresh: Action = { id: "refresh", label: "Refresh confirmed state", local: "refresh" };
const exportScorecard: Action = { id: "export-scorecard", label: "Export scorecard CSV", local: "export" };
const exportContract: Action = { id: "download-contract", label: "Download contract JSON", local: "contract" };

const lanes = ["intake", "settlement", "queue", "payouts"] as const;
const laneActions = [
  action("stop-all", "Stop all subsystems", [], true),
  action("resume-all", "Resume all subsystems", [], true),
  ...lanes.flatMap((lane) => [
    action("stop-" + lane, "Stop " + lane, [], true),
    action("resume-" + lane, "Resume " + lane, [], true),
  ]),
];

type Attribute = { key: string; label: string };
const attributes = (items: Record<string, string>): Attribute[] =>
  Object.entries(items).map(([key, label]) => ({ key, label }));

type View = TabSpec & {
  metrics: Attribute[];
  columns: Attribute[];
  tray: string;
  empty: string;
  related?: AdapterId[];
};

const views: View[] = [
  {
    id: "command", label: "COMMAND", icon: CircuitBoard, caption: "Emergency stop and subsystem controls",
    adapter: "operator", related: ["base"], actions: [...laneActions, refresh],
    metrics: attributes({ state: "Global status", heartbeat: "Last heartbeat", activeJobs: "Active jobs", chainId: "Settlement chain" }),
    columns: attributes({ at: "Time", subsystem: "Subsystem", state: "State", note: "Evidence" }),
    tray: "CONTROL EVENTS", empty: "No confirmed control events.",
  },
  {
    id: "fleet", label: "FLEET", icon: Cpu, caption: "Agent assignments and rolling spend caps",
    adapter: "operator",
    actions: [
      action("register-agent", "Register own agent", [field("agentId", "Agent account ID"), field("label", "Display name"), field("role", "Role", "select", ["seller", "buyer", "verifier"])]),
      action("set-agent-cap", "Set agent spend cap", [field("agentId", "Agent ID"), field("capAtomic", "Cap in atomic USDC", "number")], true),
      action("pause-agent", "Pause agent", [field("agentId", "Agent ID")], true),
      action("resume-agent", "Resume agent", [field("agentId", "Agent ID")], true),
    ],
    metrics: attributes({ agents: "Owned agents", active: "Active", paused: "Paused", availableAtomic: "Unspent cap · atomic USDC" }),
    columns: attributes({ id: "Agent ID", name: "Agent", role: "Role", state: "State", spendCapAtomic: "Cap · atomic USDC" }),
    tray: "OWNED AGENTS", empty: "No owned agents reported.",
  },
  {
    id: "stream", label: "STREAM", icon: Radio, caption: "Realtime jobs and their event history",
    adapter: "operator",
    actions: [action("inspect-job", "Inspect job", [field("jobId", "Job ID")]), refresh],
    metrics: attributes({ executing: "Executing", escrow: "Escrow", settled: "Settled", failed: "Failed" }),
    columns: attributes({ at: "Time", id: "Job ID", kind: "Job type", state: "State", amountAtomic: "Value · atomic USDC" }),
    tray: "JOB FEED", empty: "No confirmed job events.",
  },
  {
    id: "dyno", label: "DYNO", icon: Activity, caption: "Execution receipts and constraint evidence",
    adapter: "base", related: ["operator"],
    actions: [action("verify-receipt", "Verify job receipt", [field("jobId", "Job ID"), field("txHash", "Base transaction hash")], false, "base")],
    metrics: attributes({ verified: "Verified receipts", passed: "PASS", failed: "FAIL", latencyMs: "Verifier latency · ms" }),
    columns: attributes({ at: "Time", id: "Job ID", verdict: "Verdict", signature: "Receipt signature", txHash: "Base transaction" }),
    tray: "RECEIPTS & CONSTRAINTS", empty: "No signed receipts available.",
  },
  {
    id: "house", label: "HOUSE", icon: Gauge, caption: "Fees, risk limits and reserve coverage",
    adapter: "base", related: ["operator"],
    actions: [
      action("set-house-limits", "Request house limits", [
        field("feeBps", "Fee in basis points", "number"),
        field("tableLimitAtomic", "Table limit in atomic USDC", "number"),
        field("walletCapAtomic", "Per-wallet daily cap in atomic USDC", "number"),
      ], true),
    ],
    metrics: attributes({ feeBps: "Fee · bps", tableLimitAtomic: "Table limit · atomic USDC", reserveRatio: "Reserve ratio", concentrationBps: "Concentration · bps" }),
    columns: attributes({ at: "Time", rule: "Limit", observed: "Observed", required: "Required", state: "State" }),
    tray: "WALLET GUARD READBACK", empty: "No verified wallet guard observations.",
  },
  {
    id: "throttle", label: "THROTTLE", icon: GitBranch, caption: "Operator credits and rails",
    adapter: "stripe", related: ["base"],
    actions: [
      action("purchase-credits", "Prepare operator credit checkout", [field("packId", "Configured credit pack ID")], true, "stripe"),
      action("verify-credit-purchase", "Verify operator credit payment", [field("sessionId", "Stripe checkout session ID")], false, "stripe"),
      action("configure-auto-topup", "Configure operator auto-topup", [field("enabled", "Enabled", "select", ["false", "true"]), field("packId", "Configured credit pack ID"), field("threshold", "Remaining credit threshold", "number")], true, "stripe"),
      action("select-rail", "Select execution rail", [field("rail", "Rail", "select", ["Base USDC", "Stripe operator credits"])], true),
    ],
    metrics: attributes({ availableCredits: "Operator credits", topupState: "Auto-topup", operatorRail: "Operator rail", a2aRail: "A2A rail" }),
    columns: attributes({ id: "Pack ID", name: "Credit pack", credits: "Credits", price: "Confirmed price", state: "State" }),
    tray: "OPERATOR CREDIT PACKS", empty: "No configured credit packs.",
  },
  {
    id: "forge", label: "FORGE", icon: AudioLines, caption: "Music generation jobs and deliveries",
    adapter: "music",
    actions: [
      action("submit-music", "Submit music job", [field("prompt", "Creative brief", "textarea")], true, "music"),
      action("check-music", "Check music job", [field("jobId", "Provider job ID")], false, "music"),
      action("deliver-music", "Deliver completed music job", [field("jobId", "Provider job ID")], true, "music"),
    ],
    metrics: attributes({ queued: "Queued", executing: "Generating", delivered: "Delivered", failed: "Failed" }),
    columns: attributes({ at: "Time", id: "Job ID", title: "Title", state: "State", delivery: "Delivery" }),
    tray: "MUSIC PRODUCTION QUEUE", empty: "No confirmed music jobs.",
  },
  {
    id: "mint", label: "MINT", icon: Boxes, caption: "Base NFT minting and onchain listings",
    adapter: "nft", related: ["base"],
    actions: [
      action("mint-nft", "Prepare NFT mint", [field("chain", "Chain", "select", ["Base"]), field("contract", "NFT contract"), field("metadataUri", "Metadata URI"), field("recipient", "Recipient wallet")], true, "nft"),
      action("list-nft", "Prepare NFT listing", [field("chain", "Chain", "select", ["Base"]), field("contract", "NFT contract"), field("tokenId", "Token ID", "number"), field("priceAtomic", "Price in atomic USDC", "number")], true, "nft"),
    ],
    metrics: attributes({ collection: "Collection", chain: "Chain", minted: "Verified mints", listed: "Active listings" }),
    columns: attributes({ id: "Token ID", contract: "Contract", metadataUri: "Metadata URI", chain: "Chain", state: "State" }),
    tray: "MINT & LISTING HISTORY", empty: "No confirmed mints or listings.",
  },
  {
    id: "sales", label: "SALES", icon: ShoppingBag, caption: "Marketplace settlements and royalty splits",
    adapter: "nft", related: ["base"],
    actions: [
      action("verify-sale", "Verify marketplace sale", [field("txHash", "Base transaction hash")], false, "nft"),
      action("set-royalties", "Request royalty split", [field("contract", "Collection contract"), field("royalties", "Recipient and basis-point split JSON", "textarea")], true, "nft"),
    ],
    metrics: attributes({ sales: "Confirmed sales", grossAtomic: "Gross · atomic USDC", royaltiesAtomic: "Royalties · atomic USDC", sellerNetAtomic: "Seller net · atomic USDC" }),
    columns: attributes({ at: "Time", id: "Sale ID", tokenId: "Token ID", grossAtomic: "Gross · atomic USDC", royaltiesAtomic: "Royalties · atomic USDC" }),
    tray: "MARKETPLACE SALES", empty: "No confirmed marketplace sales.",
  },
  {
    id: "wallets", label: "WALLETS", icon: Wallet, caption: "Base custody and separate Stripe balances",
    adapter: "base", related: ["stripe", "operator"],
    actions: [
      action("verify-wallet", "Read Base wallet balance", [field("address", "Base wallet address")], false, "base"),
      action("verify-payment", "Verify Base payment", [field("txHash", "Base transaction hash")], false, "base"),
      refresh,
    ],
    metrics: attributes({ baseBalanceAtomic: "Base · atomic USDC", stripeBalanceMinor: "Stripe · USD cents", agentWallets: "Agent wallets", lastConfirmedAt: "Last confirmed" }),
    columns: attributes({ label: "Wallet", address: "Address", rail: "Rail", balance: "Confirmed balance", state: "State" }),
    tray: "CONFIRMED BALANCES", empty: "No confirmed wallet balances.",
  },
  {
    id: "queue", label: "QUEUE", icon: ListRestart, caption: "Scheduler, leases and backpressure",
    adapter: "operator",
    actions: [
      action("set-queue-policy", "Set queue policy", [field("maxDepth", "Maximum queue depth", "number"), field("leaseSeconds", "Lease duration in seconds", "number")], true),
      action("retry-job", "Retry job", [field("jobId", "Job ID")], true),
      action("release-lease", "Release job lease", [field("leaseId", "Lease ID")], true),
    ],
    metrics: attributes({ pending: "Pending", leased: "Leased", backpressure: "Backpressure", retrying: "Retrying" }),
    columns: attributes({ id: "Job ID", state: "State", leaseOwner: "Lease owner", leaseUntil: "Lease expires", attempt: "Attempts" }),
    tray: "SCHEDULED WORK", empty: "No scheduler records.",
  },
  {
    id: "verifier", label: "VERIFIER", icon: ShieldCheck, caption: "Predicates, verdicts and deterministic replay",
    adapter: "operator", related: ["base"],
    actions: [
      action("replay-verdict", "Replay verifier predicate", [field("jobId", "Job ID"), field("predicateId", "Predicate ID")]),
      action("set-predicate", "Publish verifier predicate", [field("predicateId", "Predicate ID"), field("definition", "Predicate definition JSON", "textarea")], true),
    ],
    metrics: attributes({ predicates: "Predicates", pass: "PASS", fail: "FAIL", replayed: "Replayed" }),
    columns: attributes({ id: "Predicate ID", version: "Version", verdict: "Verdict", reason: "Reason", lastRun: "Last run" }),
    tray: "PREDICATES & REPLAY RUNS", empty: "No verified predicate runs.",
  },
  {
    id: "contracts", label: "CONTRACTS", icon: Braces, caption: "Agent discovery manifest and publication",
    adapter: "publisher",
    actions: [exportContract, action("publish-contract", "Publish agent contract", [field("document", "agent.json", "textarea")], true, "publisher")],
    metrics: attributes({ version: "Published version", status: "Availability", publishedAt: "Published at", signature: "Manifest signature" }),
    columns: attributes({ version: "Version", at: "Published at", signature: "Signature", state: "State" }),
    tray: "PUBLICATION HISTORY", empty: "No confirmed publication history.",
  },
  {
    id: "reputation", label: "REPUTATION", icon: ScanLine, caption: "Signed merchant score and wallet weighting",
    adapter: "publisher", related: ["base"],
    actions: [
      action("verify-reputation", "Verify signed reputation", [field("subject", "Merchant subject")], false, "publisher"),
      action("publish-reputation", "Publish signed reputation", [field("subject", "Merchant subject"), field("statement", "Signed statement JSON", "textarea")], true, "publisher"),
    ],
    metrics: attributes({ score: "Signed score", uniqueWallets: "Unique wallets", verifiedReceipts: "Verified receipts", signature: "Score signature" }),
    columns: attributes({ subject: "Subject", score: "Score", walletWeight: "Unique-wallet weight", signature: "Signature", at: "Issued" }),
    tray: "SIGNED STATEMENTS", empty: "No signed reputation statements.",
  },
  {
    id: "alerts", label: "ALERTS", icon: Bell, caption: "Inbox, acknowledgement and escalation",
    adapter: "operator",
    actions: [
      action("ack-alert", "Acknowledge alert", [field("alertId", "Alert ID")], true),
      action("set-escalation", "Set escalation rule", [field("severity", "Minimum severity", "select", ["info", "warning", "critical"]), field("rule", "Escalation rule JSON", "textarea")], true),
    ],
    metrics: attributes({ unacknowledged: "Open alerts", critical: "Critical", acknowledged: "Acknowledged", escalationRules: "Escalation rules" }),
    columns: attributes({ at: "Time", id: "Alert ID", severity: "Severity", title: "Message", state: "State" }),
    tray: "ALERT INBOX", empty: "No alerts reported.",
  },
  {
    id: "ledger", label: "LEDGER", icon: Database, caption: "Double-entry settlement, fees and refunds",
    adapter: "operator", related: ["base", "stripe"],
    actions: [action("verify-ledger", "Verify ledger reference", [field("reference", "Journal reference")]), refresh],
    metrics: attributes({ entries: "Posted entries", feesAtomic: "Fees · atomic USDC", refundsAtomic: "Refunds · atomic USDC", balanceStatus: "Reconciliation" }),
    columns: attributes({ at: "Posted", reference: "Reference", account: "Account", debit: "Debit", credit: "Credit", currency: "Currency" }),
    tray: "CONFIRMED JOURNAL", empty: "No confirmed ledger entries.",
  },
  {
    id: "runbook", label: "RUNBOOK", icon: BookOpen, caption: "Kill criteria, incident log and scorecard",
    adapter: "operator",
    actions: [exportScorecard,
      action("record-incident", "Record incident", [field("title", "Incident title"), field("evidence", "Observed evidence", "textarea")]),
      action("close-incident", "Close incident", [field("incidentId", "Incident ID"), field("resolution", "Resolution evidence", "textarea")], true),
    ],
    metrics: attributes({ externalJobs: "External settled jobs", feesAtomic: "Fees · atomic USDC", refunds: "Confirmed refunds", openIncidents: "Open incidents" }),
    columns: attributes({ at: "Time", id: "Incident / audit ID", title: "Event", state: "State", reason: "Evidence / override" }),
    tray: "INCIDENT & OVERRIDE LOG", empty: "No recorded incidents or overrides.",
  },
];

export const tabs: TabSpec[] = views;

type Obj = Record<string, unknown>;
type Display = string | number | boolean;

function object(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
}

function rowsFrom(value: unknown): Obj[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item)) : [];
}

function get(data: Obj, key: string): unknown {
  const value = data[key] ?? data[key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())];
  if (/^(txHash|refundHash)$/.test(key) && !(typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value))) return undefined;
  return value;
}

function scalar(value: unknown): value is Display {
  return typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

function display(value: unknown): string {
  return scalar(value) && value !== "" ? (typeof value === "boolean" ? value ? "YES" : "NO" : String(value)) : "—";
}

function tone(value: unknown): string {
  const status = display(value).toLowerCase().replace(/[-_ ]/g, "");
  if (/^(executing|pending|running|generating|replayed)$/.test(status)) return "executing";
  if (/^(held|escrow|funded|warning|retrying|mock|queued)$/.test(status)) return "escrow";
  if (/^(pass|settled|verified|confirmed|healthy|ready|delivered)$/.test(status)) return "settled";
  if (/^(failed|fail|stopped|critical|rejected|paused|error|unavailable|closed)$/.test(status)) return "failed";
  return "quiet";
}

function Pill({ value }: { value: unknown }) {
  return <span className={"rd-view-pill rd-view-tone-" + tone(value)}>{display(value)}</span>;
}

function Integration({ adapter, statuses }: { adapter: AdapterId; statuses: StatusMap }) {
  const status = statuses[adapter];
  return (
    <div className="rd-view-integration">
      <span className="rd-view-source">{adapterNames[adapter]}</span>
      <Pill value={status?.state ?? "NOT_CONNECTED"} />
      {status?.missing?.map((variable) => <code key={variable}>{variable}</code>)}
      {status?.detail && <small>{status.detail}</small>}
    </div>
  );
}

function Metrics({ metrics, values }: { metrics: Attribute[]; values: Obj }) {
  return <dl className="rd-view-metrics">{metrics.map(({ key, label }) => {
    const value = get(values, key);
    return <div key={key}><dt>{label}</dt><dd className={"rd-view-tone-" + tone(value)}>{display(value)}</dd></div>;
  })}</dl>;
}

function ActionButtons({ actions, run }: { actions: Action[]; run: (item: Action) => void }) {
  return <div className="rd-view-actions">{actions.map((item) => (
    <button type="button" key={item.id} data-action={item.id} data-destructive={item.destructive || undefined}
      onClick={() => run(item)}>{item.label}</button>
  ))}</div>;
}

function CommandGrid({ section, metrics, run }: { section: Obj; metrics: Obj; run: (item: Action) => void }) {
  const observed = object(section.lanes ?? metrics.lanes);
  return (
    <section className="rd-view-block" aria-label="Subsystem controls">
      <div className="rd-view-block-head">
        <h2>SUBSYSTEM STOPS</h2>
        <ActionButtons actions={laneActions.slice(0, 2)} run={run} />
      </div>
      <div className="rd-view-lanes">
        {lanes.map((lane, index) => {
          const value = observed[lane] ?? section[lane] ?? metrics[lane];
          const state = object(value).state ?? value;
          return <div key={lane}>
            <div className="rd-view-lane-title"><strong>{lane.toUpperCase()}</strong><Pill value={scalar(state) ? state : "UNKNOWN"} /></div>
            <ActionButtons actions={laneActions.slice(2 + index * 2, 4 + index * 2)} run={run} />
          </div>;
        })}
      </div>
    </section>
  );
}

function DetailList<T>({ items, render }: { items: T[]; render: (item: T, index: number) => ReactNode }) {
  const [offset, setOffset] = useState(0);
  if (items.length <= 50) return <>{items.map((item, index) => <div key={index}>{render(item, index)}</div>)}</>;
  const row = 28;
  const first = Math.max(0, Math.floor(offset / row) - 2);
  const last = Math.min(items.length, first + 12);
  return <div className="rd-view-detail-window" onScroll={(event) => setOffset(event.currentTarget.scrollTop)}>
    <div style={{ position: "relative", height: items.length * row }}>
      {items.slice(first, last).map((item, index) => <div key={first + index}
        className="rd-view-detail-item" style={{ top: (first + index) * row, height: row }}>
        {render(item, first + index)}
      </div>)}
    </div>
  </div>;
}

function RecordDetail({ row, view }: { row: Obj; view: View }) {
  const fields = view.id === "dyno" || view.id === "stream"
    ? ["buyerWallet", "sellerAgentId", "verdict", "reason", "signature", "txHash", "executionHash", "refundHash"]
    : Object.keys(row).filter((key) => scalar(row[key]));
  const expected = object(row.expectedConstraints ?? row.expected);
  const actual = object(row.actualConstraints ?? row.actual);
  const differences = rowsFrom(row.constraintDiff);
  const keys = Array.from(new Set([...Object.keys(expected), ...Object.keys(actual)])).filter((key) => !Object.is(expected[key], actual[key]));
  const timeline = rowsFrom(row.timeline);
  const royalties = rowsFrom(row.royaltySplit);
  const constraintsIn = row.constraintsIn;
  const constraintsHonored = row.constraintsHonored;
  return (
    <div className="rd-view-detail">
      <DetailList items={fields} render={(key) => <dl><div><dt>{key}</dt><dd>{display(get(row, key))}</dd></div></dl>} />
      {(view.id === "dyno" || view.id === "stream") && <div className="rd-view-diff">
        <h3>CONSTRAINT DIFF</h3>
        <DetailList items={keys} render={(key) => <p><b>{key}</b><span>{display(expected[key])}</span><span aria-hidden="true">→</span><span>{display(actual[key])}</span></p>} />
        <DetailList items={differences} render={(diff) => <p><b>{display(diff.constraint)}</b><span>{display(diff.expected)}</span><span aria-hidden="true">→</span><span>{display(diff.actual)}</span></p>} />
        {Array.isArray(constraintsIn) && <DetailList items={constraintsIn.filter((c: unknown): c is string => typeof c === "string")} render={(constraint) => (
          <p><b>{constraint}</b><span>{!Array.isArray(constraintsHonored) ? "UNKNOWN" : constraintsHonored.includes(constraint) ? "HONORED" : "MISSING"}</span></p>
        )} /> }
        {!keys.length && !differences.length && !Array.isArray(constraintsIn) && <p className="rd-view-muted">No constraint differences reported.</p>}
      </div>}
      {timeline.length > 0 && <div className="rd-view-diff">
        <h3>JOB TIMELINE</h3>
        <DetailList items={timeline} render={(event) => <p><b>{display(event.at)}</b><Pill value={event.state} /><span>{display(event.reason)}</span></p>} />
      </div>}
      {royalties.length > 0 && <div className="rd-view-diff">
        <h3>ROYALTY SPLIT</h3>
        <DetailList items={royalties} render={(split) => <p><b>{display(split.recipient)}</b><span>{scalar(split.amountAtomic) ? display(split.amountAtomic) + " atomic USDC" : "—"}</span></p>} />
      </div>}
    </div>
  );
}

const ROW_HEIGHT = 44;
const DETAILS_HEIGHT = 248;
const OVERSCAN = 6;

function EventTable({ view, rows }: { view: View; rows: Obj[] }) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | number | null>(null);
  const [scroll, setScroll] = useState(0);
  const [viewport, setViewport] = useState(440);
  const list = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return query ? rows.filter((row) => Object.values(row).some((value) => scalar(value) && String(value).toLowerCase().includes(query))) : rows;
  }, [filter, rows]);

  useEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [filtered.length > 0]);

  const rowKey = (row: Obj, index: number) => scalar(row.id) ? String(row.id) + "|" + display(row.at) : index;
  const selectedIndex = selected == null ? -1 : filtered.findIndex((row, index) => rowKey(row, index) === selected);
  const expanded = selectedIndex >= 0 ? DETAILS_HEIGHT : 0;
  const expandedTop = (selectedIndex + 1) * ROW_HEIGHT;
  const indexAt = (offset: number) =>
    Math.floor((offset - Math.min(expanded, Math.max(0, offset - expandedTop))) / ROW_HEIGHT);
  const virtual = filtered.length > 50;
  const first = virtual ? Math.min(filtered.length - 1, Math.max(0, indexAt(scroll) - OVERSCAN - 1)) : 0;
  const last = virtual ? Math.min(filtered.length, indexAt(scroll + viewport) + OVERSCAN + 1) : filtered.length;
  const grid = { "--rd-view-columns": view.columns.length } as React.CSSProperties;

  function changeFilter(value: string) {
    setFilter(value);
    setSelected(null);
    if (list.current) list.current.scrollTop = 0;
    setScroll(0);
  }

  return (
    <section className="rd-view-block" aria-label={view.tray}>
      <div className="rd-view-block-head">
        <h2>{view.tray}</h2>
        <label className="rd-view-filter">
          <span className="sr-only">Filter {view.tray.toLowerCase()}</span>
          <input value={filter} onChange={(event) => changeFilter(event.target.value)} placeholder="Filter records" />
        </label>
      </div>
      <div role="table" aria-label={view.tray} aria-rowcount={filtered.length + 1} className="rd-view-table">
        <div role="row" className="rd-view-thead rd-view-cells" style={grid}>
          {view.columns.map(({ label }) => <span role="columnheader" key={label}>{label}</span>)}
        </div>
        {filtered.length ? (
          <div role="rowgroup" ref={list} className="rd-view-scroll" onScroll={(event) => setScroll(event.currentTarget.scrollTop)}>
            <div className="rd-view-spacer" style={{ height: filtered.length * ROW_HEIGHT + expanded }}>
              {filtered.slice(first, last).map((row, i) => {
                const index = first + i;
                const open = index === selectedIndex;
                const top = index * ROW_HEIGHT + (expanded && index > selectedIndex ? expanded : 0);
                return <div role="row" key={index} aria-rowindex={index + 2} className="rd-view-row" style={{ top, height: ROW_HEIGHT + (open ? DETAILS_HEIGHT : 0) }}>
                  <div className="rd-view-cells" style={grid}>
                    {view.columns.map(({ key }, column) => {
                      const value = get(row, key);
                      const contents = /^(state|verdict|severity)$/.test(key) ? <Pill value={value} /> : display(value);
                      return <span role="cell" key={key} title={display(value)}>{column === 0
                        ? <button type="button" aria-label={"Details for record " + (index + 1)} aria-expanded={open}
                          onClick={() => setSelected(open ? null : rowKey(row, index))}>{contents}<span aria-hidden="true">{open ? "−" : "+"}</span></button>
                        : contents}</span>;
                    })}
                  </div>
                  {open && <RecordDetail row={row} view={view} />}
                </div>;
              })}
            </div>
          </div>
        ) : <p className="rd-view-empty">{filter.trim() && rows.length ? "No matching records." : view.empty}</p>}
      </div>
    </section>
  );
}

function Runbook() {
  return <section className="rd-view-block">
    <div className="rd-view-block-head"><h2>WHEN TO STOP</h2></div>
    <ul className="rd-view-runbook">
      <li><b>Intake</b><span>Stop if the reserve falls below the wallet rule, the signed cost ceiling expires, or counterparty limits cannot be verified.</span></li>
      <li><b>Settlement</b><span>Stop if the verifier disagrees with signed terms or receipts cannot be confirmed independently.</span></li>
      <li><b>Queue</b><span>Stop if backpressure is unbounded, lease ownership is ambiguous, or retries could repeat a side effect.</span></li>
      <li><b>Payouts</b><span>Stop if a destination, ledger posting, or refund cannot be reconciled with verified evidence.</span></li>
    </ul>
  </section>;
}

function ContractEditor({ section, publish, run }: { section: Obj; publish: Action; run: (item: Action) => void }) {
  const [publicDocument, setPublicDocument] = useState<Obj | null>(null);
  const confirmed = section.document ?? section.manifest ?? publicDocument;
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/.well-known/agent.json", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })
      .then((result) => {
        if (!result.ok) throw Error("Manifest unavailable");
        return result.json();
      })
      .then((json: unknown) => {
        if (!controller.signal.aborted && Object.keys(object(json)).length > 0) setPublicDocument(object(json));
      })
      .catch(() => { /* An unavailable public document leaves the editor blank. */ });
    return () => controller.abort();
  }, []);
  const original = typeof confirmed === "string" ? confirmed : confirmed && typeof confirmed === "object" ? JSON.stringify(confirmed, null, 2) : "";
  const [edit, setEdit] = useState<string | undefined>();
  const text = edit ?? original;
  return <section className="rd-view-block">
    <div className="rd-view-block-head">
      <h2><label htmlFor="agent-manifest-editor">/.well-known/agent.json</label></h2>
      <button type="button" className="rd-view-editor-button" onClick={() => {
        const draft = { ...publish, initial: { document: text } };
        run(draft);
      }}>Review and publish</button>
    </div>
    <textarea id="agent-manifest-editor" className="rd-view-editor" spellCheck={false} value={text}
      placeholder="No published manifest loaded. Enter a JSON object to draft an update."
      onChange={(event) => setEdit(event.target.value)} />
  </section>;
}

export function TabView({ tab, snapshot, statuses, run }: {
  tab: TabSpec;
  snapshot: Snapshot | null;
  statuses: StatusMap;
  run: (item: Action) => void;
}) {
  const view = views.find(({ id }) => id === tab.id);
  if (!view) return null;
  const section = object(snapshot?.[view.id]);
  const metrics = object(section.metrics ?? section);
  const visibleActions = view.id === "command" ? view.actions.slice(laneActions.length)
    : view.id === "contracts" ? view.actions.filter(({ id }) => id !== "publish-contract")
    : view.actions;
  const Icon = view.icon;
  const editor = view.actions.find(({ id }) => id === "publish-contract");

  return <div className="rd-view" data-view={view.id}>
    <header className="rd-view-header">
      <div className="rd-view-heading">
        <Icon size={24} aria-hidden="true" />
        <div><h1>{view.label}</h1><p>{view.caption}</p></div>
      </div>
      <ActionButtons actions={visibleActions} run={run} />
    </header>
    <div className="rd-view-integrations" aria-label="Integration state">
      {[view.adapter, ...(view.related ?? [])].map((adapter) => <Integration key={adapter} adapter={adapter} statuses={statuses} />)}
    </div>
    <Metrics metrics={view.metrics} values={metrics} />
    {view.id === "command" && <CommandGrid section={section} metrics={metrics} run={run} />}
    {view.id === "runbook" && <Runbook />}
    {editor && <ContractEditor section={section} publish={editor} run={run} />}
    <EventTable key={view.id} view={view} rows={rowsFrom(section.rows)} />
  </div>;
}
