import {
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Activity,
  Bell,
  Brain,
  Crown,
  CircleStop,
  Eye,
  Orbit,
  Command as Cmd,
  Copy,
  Gamepad2,
  Gauge,
  Joystick,
  MessageSquare,
  Plus,
  Radio,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import {
  checkout,
  control,
  lanes,
  useConsole,
  type JobEvent,
  type Job,
  type Agent,
} from "./store";
import { verifyReceipt } from "./receipt";
import { scorePeriod } from "./score";
import { feeAtMinimumStake, publishedAtomic } from "./merchantFee";
import "./master.css";

import { screens, type Screen } from "./screens";
import { activeDeckSection, cockpitScreens, deckLabels, deckSections, isCockpitScreen, type CockpitScreen, type DeckSection } from "./deckSections";
import { LayoutGroup, motion, useReducedMotion } from "framer-motion";
import DeckEvidence from "./DeckEvidence";
import ControllerConsole, { type ConsoleSignal } from "./ControllerConsole";
import BrainPanel from "./BrainPanel";
import MusePanel from "../muse/MusePanel";
import PowerOverlayHost from "../xmen/PowerOverlayHost";
import { OracleDock } from "../oracle/OracleDock";
import { signOutOperator } from "@/lib/operatorAuth";
import ErrorBoundary from "@/components/ErrorBoundary";
const WorkspacePanel = lazy(() => import("./WorkspacePanel"));
const HedgeDesk = lazy(() => import("../hedge/HedgeDesk"));
const EmpireOS = lazy(() => import("./EmpireOS"));
const filters = ["all", "executing", "escrow", "settled", "failed", "rejected"];
const rowHeight = 56;
const fleetRoles = ["scout", "verifier", "settler", "router"];
const consoleLabels = Object.fromEntries(deckSections.map((id, i) => [id, deckLabels[i]])) as Record<DeckSection, string>;
const emptyFleet: Agent[] = [];
const gaugeNames = [
  "Settled jobs · external",
  "Fee revenue · USDC",
  "Average stake / job",
  "EV / job",
  "Exposure / reserve",
  "Largest buyer share",
];
const policyNames = {
  fee_bps: "Fee rate",
  table_limit: "Table limit",
  spend_cap: "Spend cap / wallet",
};
type Field = keyof typeof policyNames;
type Action = {
  id: string;
  name: string;
  run: () => void | Promise<void>;
  off?: string;
  confirm?: boolean;
};
const money = (a: number | null | undefined) =>
  a == null
    ? "—"
    : (a / 1e6).toLocaleString("en-US", {
        maximumFractionDigits: 6,
        minimumFractionDigits: 2,
      });
const short = (s: string | null | undefined, n = 8) =>
  !s ? "—" : s.length <= n ? s : s.slice(0, n);
const clock = (s: string | null | undefined, utc: boolean, ms = false) =>
  !s
    ? "—"
    : new Date(s).toLocaleTimeString("en-GB", {
        ...(utc ? { timeZone: "UTC" } : {}),
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        ...(ms ? { fractionalSecondDigits: 3 } : {}),
      });
const badge = (s: string) => <span className={"mc-chip mc-" + s}>{s}</span>;
const decimalUsdc = /^\d{1,9}(\.\d{1,6})?$/;
const principalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const atom = (s: string) => {
  if (!decimalUsdc.test(s))
    throw Error("Enter a nonnegative USDC amount with up to six decimals");
  const [a, b = ""] = s.split(".");
  return (BigInt(a) * 1000000n + BigInt(b.padEnd(6, "0"))).toString();
};
function fuzzy(text: string, q: string) {
  let i = 0;
  for (const c of text.toLowerCase()) if (c === q[i]) i++;
  return i === q.length;
}
function Datum({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mc-datum">
      <dt>{label}</dt>
      <dd>{children ?? "—"}</dd>
    </div>
  );
}
function Zone({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="mc-zone">
      <span>
        {icon}
        <h2>{title}</h2>
      </span>
      {children}
    </header>
  );
}

// Inline panel JSX must run inside the boundary, not while rendering the shell.
function DeckContent({ children }: { children: () => ReactNode }) {
  return <>{children()}</>;
}

export default function Master() {
  const [panel, setPanel] = useState<CockpitScreen>(() => {
    const id = location.hash.slice(1);
    return isCockpitScreen(id) ? id : "pit-lane";
  });
  const panelRef = useRef<CockpitScreen>(panel);
  const switchPanel = useCallback((id: string) => {
    if (isCockpitScreen(id)) {
      const target = id === "deck-command" ? "pit-lane" : id;
      panelRef.current = target;
      setPanel(target);
    }
  }, []);
  useEffect(() => {
    const sync = () => switchPanel(location.hash.slice(1));
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [switchPanel]);

  const getScreen = useCallback(() => panelRef.current, []);
  return (
    <main className="mc" aria-label="RISE Pit Lane operator cockpit">
      <ErrorBoundary label="Pit Lane" resetKey={panel} reloadScreen={panel}>
        <Cockpit panel={panel} switchPanel={switchPanel} getScreen={getScreen} />
      </ErrorBoundary>
      <PowerOverlayHost />
      <ErrorBoundary label="Oracle" reloadScreen={panel}>
        <OracleDock screens={cockpitScreens} listedScreens={deckLabels} home="pit-lane"
          getScreen={getScreen} onNavigate={switchPanel} />
      </ErrorBoundary>
    </main>
  );
}

function Cockpit({ panel, switchPanel, getScreen }: {
  panel: CockpitScreen;
  switchPanel: (id: string) => void;
  getScreen: () => CockpitScreen;
}) {
  const s = useConsole(), snap = s.snapshot;
  const hedgeStart = useRef<HTMLDivElement>(null);
  const railPolicy = useRef<HTMLDivElement>(null);
  const focusHouseRegion = (region: "hedge" | "policy") => requestAnimationFrame(() => {
    const target = (region === "hedge" ? hedgeStart : railPolicy).current;
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  });
  const deck = activeDeckSection(panel);
  const reducedMotion = useReducedMotion();
  function moveTab(event: ReactKeyboardEvent<HTMLDivElement>) {
    const current = deckSections.indexOf(deck ?? "command");
    const next = event.key === "Home" ? 0 : event.key === "End" ? deckSections.length - 1
      : event.key === "ArrowRight" ? (current + 1) % deckSections.length
      : event.key === "ArrowLeft" ? (current + deckSections.length - 1) % deckSections.length : null;
    if (next == null) return;
    event.preventDefault();
    const id = deckSections[next];
    switchPanel(`deck-${id}`);
    document.getElementById(`rise-tab-${id}`)?.focus();
  }

  const [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [utc, setUtc] = useState(false);
  const [agentId, setAgent] = useState(""),
    [selected, setSelected] = useState<number | null>(null),
    [reveal, setReveal] = useState<{ seq: number } | null>(null);
  const [freeze, setFreeze] = useState<JobEvent[] | null>(null),
    [drawer, setDrawer] = useState(""),
    [register, setRegister] = useState(false);
  const [palette, setPalette] = useState(false),
    [needle, setNeedle] = useState(""),
    [cursor, setCursor] = useState(0);
  const [confirm, setConfirm] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState("");
  const [field, setField] = useState<Field | null>(null),
    [value, setValue] = useState(""),
    [override, setOverride] = useState(false);
  const [registration, setRegistration] = useState({
    id: "",
    name: "",
    role: "scout",
    cap: "0",
    allowlist: "reconcile",
  });
  const [consoleOpen, setConsoleOpen] = useState(() => location.hash === "#console");
  const [empireOpen, setEmpireOpen] = useState(() => location.hash === "#empire");
  const [brainOpen, setBrainOpen] = useState(() => location.hash === "#brain");
  const [museOpen, setMuseOpen] = useState(() => location.hash === "#muse");
  const closeEmpire = () => {
    setEmpireOpen(false);
    if (location.hash === "#empire") history.replaceState(null, "", location.pathname + location.search);
  };
  const closeBrain = () => {
    setBrainOpen(false);
    if (location.hash === "#brain") history.replaceState(null, "", location.pathname + location.search);
  };
  const closeMuse = () => {
    setMuseOpen(false);
    if (location.hash === "#muse") history.replaceState(null, "", location.pathname + location.search);
  };
  useEffect(() => {
    const sync = () => {
      if (location.hash === "#console") setConsoleOpen(true);
      if (location.hash === "#empire") setEmpireOpen(true);
      if (location.hash === "#brain") setBrainOpen(true);
      if (location.hash === "#muse") setMuseOpen(true);
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const [offset, setOffset] = useState(0),
    [height, setHeight] = useState(600);
  const input = useRef<HTMLInputElement>(null),
    [list, setList] = useState<HTMLDivElement | null>(null),
    [detail, setDetail] = useState<HTMLDivElement | null>(null),
    cmdInput = useRef<HTMLInputElement>(null);
  const [detailHeight, setDetailHeight] = useState(0);
  const lock = useRef(false);
  const agents = snap?.agents ?? emptyFleet,
    alerts = snap?.alerts ?? [],
    unread = alerts.filter((a) => !a.acknowledged_at).length;
  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const visible = freeze ?? s.events;
  const nameOf = useCallback((j: Job) =>
    agentById.get(j.sellerAgentId ?? "")?.name ?? j.sellerAgentId ?? "—", [agentById]);
  const items = useMemo(() => {
    const term = query.trim().toLowerCase();
    return visible.filter(({ job: j }) =>
      (filter === "all" ||
        j.state === (filter === "escrow" ? "funded" : filter)) &&
      [j.id, j.buyerWallet, j.buyerId, j.sellerAgentId, nameOf(j)].some((v) =>
        v?.toLowerCase().includes(term),
      ),
    );
  }, [filter, nameOf, query, visible]);
  const active = useMemo(() => selected === null ? undefined : visible.find(e => e.seq === selected), [selected, visible]);
  const job = active?.job;
  const pendingEvents = useMemo(() => {
    if (!freeze) return 0;
    const firstKnown = s.events.findIndex(e => e.seq <= (freeze[0]?.seq ?? 0));
    return firstKnown === -1 ? s.events.length : firstKnown;
  }, [freeze, s.events]);
  const idx = useMemo(() => selected === null ? -1 : items.findIndex(e => e.seq === selected), [items, selected]),
    start = Math.max(
      0,
      Math.floor(
        (offset - (idx >= 0 && offset >= (idx + 1) * rowHeight ? detailHeight : 0)) /
          rowHeight,
      ) - 3,
    );
  const end = Math.min(items.length, start + Math.ceil(height / rowHeight) + 8);
  const held = lanes.every(
    (l) => !s.stale && snap?.lanes[l]?.state === "paused",
  );
  const empty = s.historyReady && snap?.recordedJobs === 0 && !s.stale;
  const house = s.stale ? undefined : snap?.house,
    day = 86400000,
    endTime = snap ? Date.parse(snap.asOf) + 1 : 0;
  const since = endTime - 7 * day;
  const complete = !!snap && !s.stale && s.historyReady;
  const week = scorePeriod(s.events, since, endTime, complete),
    prev = scorePeriod(s.events, since - 7 * day, since, complete);
  const concentration = scorePeriod(
    s.events,
    endTime - 30 * day,
    endTime,
    complete,
  ).concentration;
  const concentrationCap = s.terms?.buyerMaxShareBps;
  const priorShare = scorePeriod(
    s.events,
    endTime - 37 * day,
    since,
    complete,
  ).concentration;
  const ratio =
    house?.reserveAtomic != null && house.tableLimitAtomic
      ? house.reserveAtomic / house.tableLimitAtomic
      : null;
  const ratioText = ratio === null ? "—" : "1:" + Number(ratio.toFixed(2));
  const score = [
    week.count?.toString() ?? null,
    week.fee == null ? null : money(week.fee),
    week.avg == null ? null : money(week.avg),
    week.ev == null ? null : money(week.ev),
    ratio == null ? null : ratioText,
    concentration == null ? null : concentration.toFixed(2) + "%",
  ];
  const delta = (n: number | null, p: number | null, usdc = false) =>
    n == null || p == null
      ? null
      : (n - p > 0 ? "+" : "") +
        (usdc ? money(n - p) : Number((n - p).toFixed(2)).toString());
  const deltas = [
    delta(week.count, prev.count),
    delta(week.fee, prev.fee, true),
    delta(week.avg, prev.avg, true),
    delta(week.ev, prev.ev, true),
    null,
    delta(concentration, priorShare),
  ];

  useEffect(() => {
    if (palette)
      document
        .querySelector(".mc-palette li.current")
        ?.scrollIntoView({ block: "nearest" });
  }, [palette, cursor]);
  const escrow = s.stale ? null : snap?.escrowAddress;
  const evidence = s.stale ? undefined : snap?.verification;
  const noEscrow = evidence?.reserve === "no_bound_escrow";
  const quoteLabels = {
    no_bound_escrow: "NO ESCROW", unsigned: "AWAITING SIGNATURE", expired: "QUOTE EXPIRED",
    terms_mismatch: "TERMS MISMATCH", issuer_mismatch: "ISSUER MISMATCH", signed: "NO DATA",
  };
  const starter = s.terms?.starterProfile;
  const starterAmount = (value: string) => /^\d{1,15}$/.test(value) ? money(Number(value)) : null;
  const starterLimit = starter && starterAmount(starter.tableLimitAtomic);
  const starterReserve = starter && starterAmount(starter.minimumReserveAtomic);
  const feeFloor = publishedAtomic(s.terms?.feeFloorAtomic);
  const proposedFee = /^\d{1,5}$/.test(value) ? feeAtMinimumStake(s.terms, Number(value)) : null;
  const publishedCost = !s.stale ? house?.costAtomic : null;
  let priceWarning =
    "Live changes require wallet authorization. This form records an audited proposal.";
  if (
    !escrow ||
    publishedCost == null ||
    house?.reserveAtomic == null
  )
    priceWarning =
      "LIVE CHANGE BLOCKED — reserve or signed cost bound unverified.";
  if (
    field === "fee_bps" &&
    proposedFee != null &&
    publishedCost != null
  ) {
    if (proposedFee <= BigInt(publishedCost))
      priceWarning =
        "THIS PRICING IS AT OR BELOW COST-TO-SERVE (" +
        money(Number(publishedCost)) +
        " USDC/job). BLOCKED.";
  }
  if (
    field === "table_limit" &&
    house?.reserveAtomic != null &&
    /^\d{1,9}(\.\d{1,6})?$/.test(value) &&
    BigInt(atom(value)) * 20n > BigInt(house.reserveAtomic)
  )
    priceWarning = "RESERVE COVERS FEWER THAN 20 MAXIMUM JOBS. BLOCKED.";
  const off = s.stale ? "Server readback unavailable" : undefined;
  const time = (t: string | null | undefined, ms = false) => clock(t, utc, ms);
  const filtered = (f: string) => {
    setFilter(f);
    setSelected(null);
    setReveal(null);
    setOffset(0);
    list?.scrollTo(0, 0);
  };
  const search = (v: string) => {
    setQuery(v);
    setSelected(null);
    setReveal(null);
    setOffset(0);
    list?.scrollTo(0, 0);
  };
  const close = useCallback(() => {
    setPalette(false);
    setDrawer("");
    setAgent("");
    setSelected(null);
    setReveal(null);
    setRegister(false);
    setField(null);
    setConfirm("");
  }, []);
  useLayoutEffect(() => {
    const el = list;
    if (!el?.clientHeight || !reveal || reveal.seq !== selected || idx < 0 ||
      (deck !== "command" && deck !== "stream")) return;
    setReveal(null);
    const top = idx * rowHeight;
    if (top < el.scrollTop || top + rowHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = top;
      setOffset(el.scrollTop);
    }
  }, [deck, idx, list, reveal, selected]);
  useEffect(() => {
    const el = list;
    if (!el) return;
    const ob = new ResizeObserver(() => setHeight(el.clientHeight));
    ob.observe(el);
    return () => ob.disconnect();
  }, [list]);
  useEffect(() => {
    const el = detail;
    if (!el) return;
    const ob = new ResizeObserver(() => setDetailHeight(el.offsetHeight));
    ob.observe(el);
    return () => ob.disconnect();
  }, [detail]);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(""), 5000);
    return () => clearTimeout(t);
  }, [confirm]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(""), 1000);
    return () => clearTimeout(t);
  }, [copied]);
  useEffect(() => {
    if (palette) cmdInput.current?.focus();
  }, [palette]);
  const togglePalette = () => {
    setNeedle("");
    setCursor(0);
    setPalette((v) => !v);
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePalette();
      } else if (e.key === "Escape") {
        close();
      } else if (
        e.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(
          (e.target as HTMLElement).tagName,
        )
      ) {
        e.preventDefault();
        const current = activeDeckSection(getScreen());
        if (current !== "command" && current !== "stream") switchPanel("deck-stream");
        requestAnimationFrame(() => input.current?.focus());
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [close, getScreen, switchPanel]);
  const wallet = s.stale ? null : escrow ?? snap?.ownerWallet ?? null;
  const actions: Action[] = [];
  function add(
    id: string,
    name: string,
    run: Action["run"],
    disabled?: string,
    two = false,
  ) {
    actions.push({ id, name, run, off: disabled, confirm: two });
  }
  async function execute(a: Action | undefined) {
    if (!a || a.off || lock.current) return;
    if (a.confirm && confirm !== a.id) {
      setConfirm(a.id);
      return;
    }
    setConfirm("");
    setPalette(false);
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await a.run();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Command failed");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const copy = (id: string, label: string, v: string | undefined | null) =>
    add(
      id,
      "Copy " + label,
      async () => {
        await navigator.clipboard.writeText(v!);
        setCopied(id);
      },
      v ? undefined : "No confirmed " + label,
    );
  copy("wallet", escrow ? "Base escrow address" : "operator wallet address", wallet);
  add(
    "verify-receipt",
    "Verify receipt signature",
    async () => {
      if (!job || !escrow) return;
      await verifyReceipt(job, escrow);
      setNotice(
        "Verified signed escrow receipt on finalized Base transaction " +
          job.txHash,
      );
    },
    escrow &&
      job?.receiptSignature &&
      job.txHash &&
      job.executionHash
      ? undefined
      : "Missing bound escrow or signed Base receipt",
  );
  add(
    "explorer",
    "Open Base transaction",
    () => {
      window.open(
        "https://basescan.org/tx/" + job?.txHash,
        "_blank",
        "noopener,noreferrer",
      );
    },
    /^0x[0-9a-f]{64}$/i.test(job?.txHash ?? "")
      ? undefined
      : "No Base transaction",
  );
  copy("tx", "tx", job?.txHash);
  copy("receipt", "receipt", job?.receiptSignature);
  copy("execution", "execution hash", job?.executionHash);
  copy("refund", "refund hash", job?.refundHash);
  add(
    "all-stop",
    "Pause all",
    () => control("pause", { lane: "all" }),
    off ?? (held ? "All stops confirmed" : undefined),
    true,
  );
  add(
    "all-run",
    "Resume all",
    () => control("resume", { lane: "all" }),
    off ??
      (!lanes.some((l) => snap?.lanes[l]?.held)
        ? "No requested stop to release"
        : undefined),
    true,
  );
  for (const l of lanes) {
    const row = snap?.lanes[l];
    add(
      "lane-" + l,
      (row?.held ? "Resume " : "Pause ") + l,
      () => control(row?.held ? "resume" : "pause", { lane: l }),
      off,
      true,
    );
  }
  add("oracle", "Open Oracle chat", () => {
    const b = document.querySelector<HTMLButtonElement>(
      'button[aria-controls="oracle-chat"]',
    );
    if (b?.getAttribute("aria-expanded") !== "true") b?.click();
  });
  add("sections", "Open workspace sections", () => setDrawer((v) => v === "sections" ? "" : "sections"));
  for (const id of deckSections)
    add("deck-" + id, "Open " + id.toUpperCase(), () => {
      switchPanel("deck-" + id);
      setDrawer("");
    });
  for (const [id, name] of Object.entries(screens))
    add("section-" + id, "Open " + name, () => {
      switchPanel(id);
      setDrawer("");
    });
  add("signout", "Sign out", signOutOperator, undefined, true);
  const openDocument = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
  const merchant = import.meta.env.VITE_SUPABASE_URL + "/functions/v1/agent-merchant/";
  add("open-discovery", "Open discovery JSON", () => { openDocument(import.meta.env.BASE_URL + ".well-known/agent.json"); });
  add("open-merchant-manifest", "Open merchant manifest", () => { openDocument(merchant + "manifest"); });
  add("open-public-reputation", "Open reputation JSON", () => { openDocument(merchant + "reputation"); });
  add("utc", "Toggle local / UTC time", () => setUtc((v) => !v));
  add("alerts", "Open alert inbox", () => switchPanel("deck-alerts"));
  add("close", "Close expansion", close);
  add("console", "Open console", () => setConsoleOpen(true));
  add("empire", "Open Empire OS", () => { setConsoleOpen(false); setEmpireOpen(true); });
  add("brain", "Open App Brain", () => { setConsoleOpen(false); setEmpireOpen(false); setBrainOpen(true); });
  add("runbook", "Read operating runbook", () => switchPanel("deck-runbook"));
  add("hedge-desk", "Open Hedge Desk", () => {
    switchPanel("deck-house");
    focusHouseRegion("hedge");
  });
  add("pause-feed", freeze ? "Resume stream" : "Pause stream", () =>
    setFreeze(freeze ? null : s.events),
  );
  add("find", "Search job / wallet / agent", () => {
    if (deck !== "command" && deck !== "stream") switchPanel("deck-stream");
    requestAnimationFrame(() => input.current?.focus());
  });
  for (const f of filters)
    add("filter-" + f, "Filter stream " + f, () => {
      if (deck !== "command" && deck !== "stream") switchPanel("deck-stream");
      filtered(f);
    });
  add("reg", "Register agent", () => {
    if (deck !== "fleet") switchPanel("deck-fleet");
    setRegister((v) => !v);
  }, off);
  const registrationArgs = {
    ...registration,
    id: registration.id.trim(),
    name: registration.name.trim(),
    allowlist: [...new Set(registration.allowlist.split(",").map(x => x.trim()).filter(Boolean))],
  };
  const registrationError = !principalId.test(registrationArgs.id)
    ? "Enter an existing agent account UUID"
    : Array.from(registrationArgs.name).length < 1 || Array.from(registrationArgs.name).length > 60
      ? "Enter a name of 1–60 characters"
      : !decimalUsdc.test(registrationArgs.cap)
        ? "Enter a nonnegative USDC amount with up to six decimals"
        : !fleetRoles.includes(registrationArgs.role) || registrationArgs.allowlist.some(x => x !== "reconcile")
          ? "Use a listed role and the supported reconcile endpoint"
          : undefined;
  function changeRegistration(update: Partial<typeof registration>) {
    setRegistration(current => ({ ...current, ...update }));
    setConfirm("");
  }
  add(
    "save-agent",
    "Save agent registration",
    async () => {
      await control("register", {
        ...registrationArgs,
        cap: atom(registrationArgs.cap),
      });
      setRegister(false);
    },
    !register ? "Open registration" : off ?? registrationError,
    true,
  );
  for (const a of agents) {
    add("open-" + a.id, "Open agent " + a.name, () => {
      if (deck !== "command" && deck !== "fleet") switchPanel("deck-fleet");
      setAgent(a.id === agentId ? "" : a.id);
      requestAnimationFrame(() => document.getElementById("fleet-" + a.id)?.scrollIntoView({ block: "nearest" }));
    });
    add(
      "hold-" + a.id,
      (a.paused ? "Resume agent " : "Pause agent ") + a.name,
      () =>
        control(a.paused ? "resume_agent" : "pause_agent", { deviceId: a.id }),
      off,
      true,
    );
  }
  const jobAction = (e: JobEvent, toggle = false): Action => ({
    id: "job-" + e.seq,
    name: "Open job " + e.job.id + " " + e.job.state,
    run: () => {
      if (!items.some((row) => row.seq === e.seq)) {
        filtered("all");
        search("");
      }
      if (freeze && !visible.some(row => row.seq === e.seq)) setFreeze(null);
      if (deck !== "command" && deck !== "stream") switchPanel("deck-stream");
      const next = toggle && selected === e.seq ? null : e.seq;
      if (next !== selected) setDetailHeight(0);
      setSelected(next);
      setReveal(next === null ? null : { seq: next });
    },
  });
  if (needle.toLowerCase().startsWith("search job "))
    add("typed-search", needle, () => {
      if (deck !== "command" && deck !== "stream") switchPanel("deck-stream");
      search(needle.slice(11));
    });
  for (const a of alerts) {
    add(
      "ack-" + a.id,
      "Acknowledge alert " + a.id,
      () => control("read_alert", { alertId: a.id }),
      a.acknowledged_at ? "Already read" : off,
    );
    add(
      "related-" + a.id,
      "Search job " + a.job_id,
      () => {
        filtered("all");
        search(a.job_id!);
        switchPanel("deck-stream");
      },
      a.job_id ? undefined : "No related job",
    );
  }
  for (const key of Object.keys(policyNames) as Field[])
    add(
      "edit-" + key,
      "Edit " + policyNames[key],
      () => {
        setField(key);
        setValue("");
        setOverride(false);
        switchPanel("deck-house");
        focusHouseRegion("policy");
      },
      off,
    );
  add(
    "policy",
    "Log policy override request",
    async () => {
      if (!field) return;
      const v = field === "fee_bps" ? value : atom(value);
      await control("request_policy", { field, value: v, override });
      setField(null);
      setNotice("Override request logged. Wallet policy unchanged.");
    },
    !field
      ? "Select a policy field"
      : !override
        ? "Explicit override required"
        : off,
    true,
  );
  add(
    "pack5",
    "Credit pack $5 / 100 QUBO runs",
    () => checkout(100),
    s.pack?.amount === 500 && s.pack.units === 100
      ? undefined
      : "NOT CONFIGURED",
    true,
  );
  add("pack20", "Credit pack $20 / 500", () => checkout(500),
    s.pit?.largePack?.amount === 2000 && s.pit.largePack.units === 500 ? undefined : "NOT CONFIGURED", true);
  add("topup", "Auto-topup", () => {}, "NOT CONFIGURED");
  add(
    "csv",
    "Export scorecard CSV",
    () => {
      const cells = [
        "metric,value,rail,as_of",
        ...gaugeNames.map((n, i) =>
          [
            n,
            score[i]?.replace(/,/g, "") ?? "",
            "BASE_USDC",
            snap?.asOf ?? "",
          ].join(","),
        ),
        [
          "Auto-refunds executed",
          week.refunds ?? "",
          "BASE_USDC",
          snap?.asOf ?? "",
        ].join(","),
        [
          "Period start",
          new Date(since).toISOString(),
          "BASE_USDC",
          snap?.asOf ?? "",
        ].join(","),
      ];
      const href = URL.createObjectURL(
        new Blob([cells.join("\r\n")], { type: "text/csv" }),
      );
      const a = document.createElement("a");
      a.href = href;
      a.download = "rise-scorecard.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    },
    off,
  );
  const index = new Map(actions.map((a) => [a.id, a]));
  function button(action: string | Action, body?: ReactNode, cls = "") {
    const a = typeof action === "string" ? index.get(action) : action;
    if (!a) return null;
    const id = a.id;
    return (
      <button
        type="button"
        key={id}
        className={cls + (confirm === id ? " mc-confirm" : "")}
        disabled={!!a.off || busy}
        title={a.off ?? a.name}
        aria-label={a.name}
        onClick={() => void execute(a)}
      >
        {confirm === id
          ? "CONFIRM " + a.name.toUpperCase()
          : copied === id
            ? "COPIED"
            : (body ?? a.name)}
      </button>
    );
  }
  const textCopy = (id: string, v: string | null | undefined) =>
    v ? (
      <>
        {short(v, 18)} {button(id, <Copy size={13} />)}
      </>
    ) : (
      "—"
    );
  const dt = (label: string, v: ReactNode) => (
    <Datum key={label} label={label}>
      {v}
    </Datum>
  );
  const commandQuery = needle.toLowerCase().trim();
  const entries = palette ? actions.filter((a) => fuzzy(a.name, commandQuery)).slice(0, 120) : [];
  if (palette && entries.length < 120) {
    for (const e of visible) {
      if (fuzzy("Open job " + e.job.id + " " + e.job.state, commandQuery)) entries.push(jobAction(e));
      if (entries.length >= 120) break;
    }
  }
  function detailBody(j: Job) {
    const timeline = s.events
      .filter((e) => e.job.id === j.id)
      .slice()
      .reverse();
    return (
      <div className="mc-job-detail" ref={setDetail}>
        <h3>Job detail</h3>
        <dl>
          {dt("Job ID", j.id)}
          {dt("Buyer wallet", j.buyerWallet)}
          {dt("Seller agent", nameOf(j))}
          {dt("Endpoint", j.endpoint)}
          {dt(
            "Amount / fee / net",
            [j.amountAtomic, j.feeAtomic, j.netAtomic].map(money).join(" / ") +
              " USDC",
          )}
          {dt("Verifier", j.verifierVerdict)}
          {dt("Predicate", j.predicate)}
          {dt("Execution hash", textCopy("execution", j.executionHash))}
          {dt("Receipt signature", textCopy("receipt", j.receiptSignature))}
          {dt("Base tx", textCopy("tx", j.txHash))}
          {j.state === "failed" &&
            dt(
              j.refundHash ? "AUTO-REFUND ISSUED" : "REFUND PENDING",
              textCopy("refund", j.refundHash),
            )}
          {j.rejectCode && dt("Reject code", j.rejectCode)}
        </dl>
        <h4>Constraints in / honored</h4>
        {j.constraintsIn?.length ? (
          j.constraintsIn.map((c) => (
            <p key={c}>
              {j.constraintsHonored == null
                ? "?"
                : j.constraintsHonored.includes(c)
                  ? "✓"
                  : "−"}{" "}
              {c}
            </p>
          ))
        ) : (
          <p>NO DATA</p>
        )}
        <h4>Timeline</h4>
        {timeline.map((e) => (
          <p key={e.seq}>
            {time(e.at, true)} · {e.job.stage ?? e.job.state}
          </p>
        ))}
      </div>
    );
  }
  function agentDetail(a: Agent) {
    const jobs = s.events.filter(
      (e) => e.job.sellerAgentId === a.id || e.job.buyerId === a.id,
    );
    const unique = [...new Set(jobs.map((e) => e.job.id))].slice(0, 5);
    return (
      <div className="mc-agent-detail">
        <dl>
          {dt("Wallet", a.wallet)}
          {dt(
            "Spend / 24h cap",
            money(a.spendAtomic) + " / " + money(a.capAtomic),
          )}
          {dt("Reset", a.capAtomic == null ? "—" : "Rolling 24 hours")}
          {dt("Allowlist", a.allowlist?.join(", "))}
        </dl>
        <h4>Last five jobs</h4>
        {unique.length ? (
          unique.map((id) => {
            const e = jobs.find((z) => z.job.id === id)!;
            return button(jobAction(e), short(id) + " · " + e.job.state);
          })
        ) : (
          <p>No recorded jobs</p>
        )}
        {button("hold-" + a.id)}
      </div>
    );
  }
  /* Live readback only: a tile glows when its tab has something real to show. */
  const consoleSignals: Partial<Record<DeckSection, ConsoleSignal>> = {};
  if (s.stale || lanes.some((l) => snap?.lanes[l]?.held || snap?.lanes[l]?.state === "paused"))
    consoleSignals.command = "attention";
  if (unread > 0) consoleSignals.alerts = "attention";
  if (agents.some((a) => a.paused)) consoleSignals.fleet = "attention";
  else if (agents.some((a) => a.executing)) consoleSignals.fleet = "live";
  if (s.stream && s.events.length) consoleSignals.stream = "live";
  return (
    <>
      <ControllerConsole
        open={consoleOpen}
        signals={consoleSignals}
        selected={deck}
        labels={consoleLabels}
        stop={button("all-stop", <><CircleStop size={15} /> PAUSE ALL</>, "mc-kill-btn")}
        onGo={(id) => { setConsoleOpen(false); setDrawer(""); switchPanel("deck-" + id); }}
        onLeave={() => setConsoleOpen(false)}
      />
      {!consoleOpen && !empireOpen && !brainOpen && !museOpen && (
        <>
          <button type="button" className="mc-console-btn" aria-label="Open console" title="Open console"
            onClick={() => setConsoleOpen(true)}>
            <Joystick aria-hidden="true" />
          </button>
          <button type="button" className="mc-empire-btn" aria-label="Open Empire OS" title="Open Empire OS"
            onClick={() => setEmpireOpen(true)}>
            <Crown aria-hidden="true" />
          </button>
          <button type="button" className="mc-brain-btn" aria-label="Open App Brain" title="Open App Brain"
            onClick={() => setBrainOpen(true)}>
            <Brain aria-hidden="true" />
          </button>
          <button type="button" className="mc-brain-btn" aria-label="Open Muse" title="Open Muse — in-app assistant, $0 spent, never calls a provider"
            onClick={() => setMuseOpen(true)}>
            <MessageSquare aria-hidden="true" />
          </button>
          <button type="button" className="mc-brain-btn" aria-label="Open Vault Overseer" title="Open Vault Overseer — God View, God Sandbox, God Game"
            onClick={() => { location.hash = '#overseer'; }}>
            <Eye aria-hidden="true" />
          </button>
        </>
      )}
      {empireOpen && (
        <ErrorBoundary label="Empire OS" reloadScreen={panel}>
          <Suspense fallback={<p className="mc-hedge-loading" role="status">Loading Empire OS…</p>}>
            <EmpireOS onClose={closeEmpire} />
          </Suspense>
        </ErrorBoundary>
      )}
      {brainOpen && (
        <ErrorBoundary label="App Brain" reloadScreen={panel}>
          <BrainPanel onClose={closeBrain} stop={button("all-stop", <><CircleStop size={15} /> PAUSE ALL</>, "mc-kill-btn")} onGo={(id) => { setBrainOpen(false); setDrawer(""); switchPanel("deck-" + id); }} />
        </ErrorBoundary>
      )}
      {museOpen && (
        <ErrorBoundary label="Muse" reloadScreen={panel}>
          <MusePanel onClose={closeMuse} stop={button("all-stop", <><CircleStop size={15} /> PAUSE ALL</>, "mc-kill-btn")} onGo={(id) => { setMuseOpen(false); setDrawer(""); switchPanel("deck-" + id); }} />
        </ErrorBoundary>
      )}
      <header className="mc-kill">
        <h1>
          <Activity size={19} />
          RISE PIT LANE
          <i className="mc-spark" aria-hidden="true" />
          <i className="mc-spark" aria-hidden="true" />
          <i className="mc-spark" aria-hidden="true" />
        </h1>
        <div className="mc-k-data">
          <label>
            {escrow ? "ESCROW" : "OWNER"}{" "}
            {button(
              "wallet",
              wallet ? short(wallet) + "…" + wallet.slice(-4) : "—",
            )}
          </label>
          <label>
            CAP{" "}
            <b>
              {money(house?.remainingAtomic)} /{" "}
              {money(house?.walletLimitAtomic)} USDC
            </b>
          </label>
          <label>
            RESERVE <b>{ratioText}</b>
          </label>
        </div>
        <div className="mc-tools">
          {button("section-play", <><Gamepad2 size={16} /><span className="mc-tool-label">Strategy Table</span></>, "mc-strategy")}
          {button("brain", <><Brain size={16} /><span className="mc-tool-label">App Brain</span></>)}
          <button type="button" className="mc-powers" aria-label="Use X-Men powers" aria-haspopup="dialog" title="Use X-Men powers"
            onClick={() => window.dispatchEvent(new Event('rise:open-xmen'))}>
            <Orbit size={16} /><span className="mc-tool-label">Powers</span>
          </button>
          {button("sections", <><SlidersHorizontal size={16} /><span className="mc-tool-label">Workspace tools</span></>, "mc-sections-toggle")}
          {button("utc", utc ? "UTC" : "LOCAL", "mc-time-tool")}
          <button
            title="Commands (Ctrl+K)"
            aria-label="Command palette"
            onClick={togglePalette}
          >
            <Cmd size={16} />
          </button>
          {button(
            "alerts",
            <>
              <Bell size={15} />
              {snap ? unread : "—"}
            </>,
          )}
          {button(
            "all-stop",
            <>
              <CircleStop size={15} /> PAUSE ALL
            </>,
            "mc-kill-btn",
          )}
        </div>
      </header>
      <LayoutGroup id="rise-deck">
        <div className="mc-tabs" role="tablist" aria-label="RISE Deck sections" onKeyDown={moveTab}>
          {deckSections.map((id, i) => (
            <button type="button" role="tab" key={id} id={`rise-tab-${id}`} aria-controls={`rise-panel-${id}`}
              aria-selected={deck === id} tabIndex={deck === id || (deck === null && id === "command") ? 0 : -1}
              onClick={() => { setDrawer(""); switchPanel(`deck-${id}`); }}>
              {deck === id && <motion.span aria-hidden="true" className="mc-tab-marker" layoutId="rise-active-tab"
                transition={{ duration: reducedMotion ? 0 : 0.16 }} />}
              {deckLabels[i]}
            </button>
          ))}
        </div>
      </LayoutGroup>
      <div className="mc-stops" aria-label="Four subsystem stops">
        {lanes.map((l) => {
          const r = snap?.lanes[l];
          const st = s.stale ? "unknown" : (r?.state ?? "unknown");
          return button(
            "lane-" + l,
            <>
              <i />
              {l} <b>{st}</b>
              {r?.held && st === "unknown" ? " · HOLD REQUESTED" : ""}
            </>,
            "mc-stop mc-" + st,
          );
        })}
        <span className="mc-wire">{s.stale ? "Wallet readback unavailable" : snap?.walletStatus}</span>
        <span className="mc-wire">
          <i className={s.stream ? "mc-online" : ""} />
          {s.stream ? "Realtime" : "Connecting"}
        </span>
      </div>
      {held && (
        <div className="mc-banner">
          ALL STOPS ENGAGED — intake, settlement, queue, payouts confirmed paused at{" "}
          {time(snap?.asOf ?? null)}
        </div>
      )}
      {(notice || s.error) && (
        <output className="mc-notice">{notice || s.error}</output>
      )}
      {deckSections.filter(id => id !== deck).map(id => (
        <section hidden role="tabpanel" key={id} id={`rise-panel-${id}`} aria-labelledby={`rise-tab-${id}`} />
      ))}
      {!deck && (
        <section className="mc-workspace-panel" aria-label={screens[panel as Screen]}>
          <Zone icon={<Activity />} title={screens[panel as Screen]}>
            {button("section-pit-lane", "Back to Command")}
          </Zone>
          <div className="mc-scroll">
            <ErrorBoundary key={panel} label={screens[panel as Screen]} reloadScreen={panel}>
              <Suspense fallback={<p>Loading section…</p>}>
                <WorkspacePanel panel={panel as Screen} switchTab={switchPanel} />
              </Suspense>
            </ErrorBoundary>
          </div>
        </section>
      )}
      <div className="mc-content" role={deck ? "tabpanel" : undefined} id={deck ? `rise-panel-${deck}` : undefined}
        aria-labelledby={deck ? `rise-tab-${deck}` : undefined} tabIndex={deck ? 0 : undefined} hidden={!deck}>
      <ErrorBoundary label={deck?.toUpperCase()} resetKey={panel} reloadScreen={panel}>
      <DeckContent>{() => <>
      <div className="mc-work" data-deck-view={deck ?? ""}>
        <section className="mc-fleet">
          <Zone icon={<Users />} title="Fleet">
            <b>{snap ? agents.length : "—"}</b>
            {button("reg", <Plus size={17} />)}
          </Zone>
          {register && (
            <form
              className="mc-form"
              onSubmit={(e) => {
                e.preventDefault();
                void execute(index.get("save-agent"));
              }}
            >
              <h3>Register existing principal</h3>
              {(["id", "name", "cap", "allowlist"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      id: "Account ID",
                      name: "Name",
                      cap: "Spend cap · USDC / 24h",
                      allowlist: "Allowed endpoints",
                    }[k]
                  }
                  <input
                    required={k !== "allowlist"}
                    value={registration[k]}
                    onChange={(e) =>
                      changeRegistration({ [k]: e.target.value })
                    }
                  />
                </label>
              ))}
              <label>
                Role
                <select
                  value={registration.role}
                  onChange={(e) =>
                    changeRegistration({ role: e.target.value })
                  }
                >
                  {fleetRoles.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {registrationError && <p>{registrationError}</p>}
              {button("save-agent")}
            </form>
          )}
          <div className="mc-scroll">
            {agents.map((a) => (
              <div key={a.id} id={"fleet-" + a.id}>
                {button(
                  "open-" + a.id,
                  <>
                    <i
                      className={
                        "mc-dot mc-" +
                        (a.paused
                          ? "paused"
                          : a.executing
                            ? "executing"
                            : "idle")
                      }
                    />
                    <span>
                      <strong>{a.name}</strong>
                      <small>
                        {a.role} · {time(a.lastSeenAt)}
                      </small>
                    </span>
                    <b>
                      {money(a.spendAtomic)} / {money(a.capAtomic)}
                    </b>
                  </>,
                  "mc-agent",
                )}
                {a.id === agentId && agentDetail(a)}
              </div>
            ))}
            {snap && !agents.length && (
              <div className="mc-empty">
                NO AGENTS REGISTERED — register one to begin{" "}
                {button("reg", "＋")}
              </div>
            )}
          </div>
        </section>
        <section className="mc-stream">
          <Zone icon={<Radio />} title="Live stream">
            {button("pause-feed", freeze ? "Resume" : "Pause stream")}
          </Zone>
          <div className="mc-filter">
            {filters.map((f) =>
              button(
                "filter-" + f,
                f,
                "mc-filter-btn " + (filter === f ? "on" : ""),
              ),
            )}
          </div>
          <input
            className="mc-search"
            ref={input}
            aria-label="Filter by job, wallet or agent"
            placeholder="Search job, wallet or agent     /"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {freeze &&
            button(
              { id: "resume-pending", name: "Resume stream and show new events", run: () => setFreeze(null) },
              pendingEvents + " new events",
            )}
          <div className="mc-columns">
            <span>TIME / JOB</span>
            <span>AGENT → ENDPOINT</span>
            <span>USDC / LATENCY</span>
          </div>
          <div
            className="mc-events"
            ref={setList}
            onScroll={(e) => setOffset(e.currentTarget.scrollTop)}
          >
            {!items.length && (
              <div className="mc-empty">
                {query || filter !== "all"
                  ? "NO MATCHING EVENTS"
                  : empty
                    ? "0 VERIFIED PAID CALLS — no live traffic"
                    : s.historyReady
                      ? "NO RECORDED EVENTS"
                      : "AWAITING VERIFIED FEED"}
              </div>
            )}
            <div
              style={{
                height: items.length * rowHeight + (idx >= 0 ? detailHeight : 0),
                position: "relative",
              }}
            >
              {items.slice(start, end).map((e, i) => {
                const j = e.job;
                return (
                  <div
                    key={e.seq}
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top:
                        (start + i) * rowHeight +
                        (idx >= 0 && start + i > idx ? detailHeight : 0),
                    }}
                  >
                    <button
                      className={"mc-event mc-row-" + j.state}
                      aria-expanded={selected === e.seq}
                      onClick={() => void execute(jobAction(e, true))}
                    >
                      <span>
                        {time(e.at, true)}
                        <small>{short(j.id)}</small>
                      </span>
                      <span>
                        {nameOf(j)} → {j.endpoint ?? "—"}
                        <small>
                          {badge(j.state === "funded" ? "escrow" : j.state)}{" "}
                          {j.rejectCode}
                        </small>
                      </span>
                      <span>
                        {money(j.amountAtomic)}
                        <small>
                          {j.latencyMs == null ? "—" : j.latencyMs + " ms"}
                        </small>
                      </span>
                    </button>
                    {selected === e.seq && detailBody(j)}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        <aside className="mc-right">
          <Zone icon={<Gauge />} title="Dyno">
            {button("csv", "CSV")}
          </Zone>
          <div className="mc-scroll">
            <div className="mc-dyno-content">
            {job ? (
              <div className="mc-dyno-job">
                <h3>{short(job.id)} / RECEIPT</h3>
                <dl>
                  {dt(
                    "Constraint retention",
                    job.constraintsIn?.length && job.constraintsHonored ? (
                      <>
                        <meter
                          min={0}
                          max={job.constraintsIn.length}
                          value={
                            job.constraintsIn.filter((c) =>
                              job.constraintsHonored?.includes(c),
                            ).length
                          }
                        />{" "}
                        {Math.round(
                          (job.constraintsIn.filter((c) =>
                            job.constraintsHonored?.includes(c),
                          ).length /
                            job.constraintsIn.length) *
                            100,
                        )}
                        %
                      </>
                    ) : (
                      "—"
                    ),
                  )}
                  {dt("Verifier", job.verifierVerdict)}
                  {dt(
                    "Execution hash",
                    textCopy("execution", job.executionHash),
                  )}
                  {dt(
                    "Signature",
                    <>
                      {textCopy("receipt", job.receiptSignature)}{" "}
                      {button("verify-receipt", "Verify")}
                    </>,
                  )}
                  {dt(
                    "Base transaction",
                    job.txHash
                      ? button("explorer", short(job.txHash) + " ↗")
                      : "—",
                  )}
                </dl>
              </div>
            ) : (
              <div className="mc-gauges">
                {gaugeNames.map((g, i) => (
                  <div key={g}>
                    <b
                      className={
                        (i === 4 && ratio != null && ratio < 20) ||
                        (i === 5 && concentration != null && concentrationCap != null && concentration * 100 > concentrationCap)
                          ? "mc-danger"
                          : !score[i] || Number(score[i]) === 0
                            ? "mc-muted"
                            : ""
                      }
                    >
                      {score[i] ?? "—"}
                    </b>
                    <label>{g}</label>
                    <small data-trend={deltas[i]?.startsWith("+") ? "up" : deltas[i]?.startsWith("-") ? "down" : undefined}>
                      {deltas[i] != null
                        ? "Δ " + deltas[i] + " vs last week"
                        : "NO DATA"}
                    </small>
                  </div>
                ))}
              </div>
            )}
            </div>
            <div className="mc-house-content">
            {deck === "house" && <div ref={hedgeStart} tabIndex={-1}>
              <ErrorBoundary label="Hedge Desk" reloadScreen={panel}><Suspense fallback={<p className="mc-hedge-loading" role="status">Loading Hedge Desk…</p>}>
                <HedgeDesk onRailPolicy={() => focusHouseRegion("policy")} />
              </Suspense></ErrorBoundary>
            </div>}
            <div ref={railPolicy} tabIndex={deck === "house" ? -1 : undefined} aria-label="Rail policy">
            <Zone icon={<SlidersHorizontal />} title="House">
              <small>BASE USDC</small>
            </Zone>
            <div className="mc-house">
              <dl>
                {(Object.keys(policyNames) as Field[]).map((k) =>
                  dt(
                    policyNames[k],
                    <>
                      {k === "fee_bps"
                        ? s.terms
                          ? (s.terms.feeBps / 100).toFixed(2) + "%"
                          : "—"
                        : money(
                            k === "table_limit"
                              ? house?.tableLimitAtomic
                              : house?.walletLimitAtomic,
                          )}{" "}
                      {button("edit-" + k, "Edit")}
                    </>,
                  ),
                )}
                {dt("Published fee floor", feeFloor === null ? "—" : money(Number(feeFloor)) + " USDC/job")}
                {dt("Reserve", noEscrow ? "NO ESCROW" : evidence?.reserve === "custody_unverified" ? "CUSTODY UNVERIFIED" : money(house?.reserveAtomic))}
                {dt("Reserve ratio", evidence?.reserve === "shortfall" ? <span className="mc-danger">{ratioText} · SHORTFALL</span> : ratioText)}
                {dt(
                  "Fail → auto-refund",
                  noEscrow ? "UNAVAILABLE · NO ESCROW" : house?.autoRefundEnabled == null
                    ? "UNCONFIRMED"
                    : house.autoRefundEnabled
                      ? "ENABLED"
                      : "DISABLED",
                )}
                {dt(
                  "Cost bound",
                  publishedCost != null
                    ? money(publishedCost) + " USDC"
                    : evidence?.costQuote ? quoteLabels[evidence.costQuote] ?? "NO DATA" : "NO DATA",
                )}
                {dt("Job intake", s.terms?.admission?.toUpperCase())}
                {s.terms?.admission === "closed" && starter?.status === "planned" && starterLimit && starterReserve &&
                  dt("Planned starter terms", starterLimit + " USDC/job · " + starterReserve + " USDC reserve required")}
              </dl>
              {field && (
                <form
                  className="mc-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void execute(index.get("policy"));
                  }}
                >
                  <label>
                    {policyNames[field]} ·{" "}
                    {field === "fee_bps" ? "basis points" : "USDC"}
                    <input
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      required
                    />
                  </label>
                  <p className="mc-danger">{priceWarning}</p>
                  <label>
                    <input
                      type="checkbox"
                      checked={override}
                      onChange={(e) => setOverride(e.target.checked)}
                    />{" "}
                    Log override as a draft only
                  </label>
                  {button("policy")}
                </form>
              )}
              {deck === "command" && button("hedge-desk", "Hedge Desk ↗")}
              {button("runbook", "Runbook ↗")}
            </div>
            </div>
            </div>
          </div>
        </aside>
      </div>
      <footer className="mc-throttle" data-deck-view={deck ?? ""}>
        <h2>Throttle</h2>
        {button(
          "pack5",
          <>
            $5 / 100 QUBO{" "}
            <small>{index.get("pack5")?.off ?? "STRIPE CHECKOUT"}</small>
          </>,
        )}
        {button(
          "pack20",
          <>
            $20 / 500 <small>{index.get("pack20")?.off ?? "STRIPE CHECKOUT"}</small>
          </>,
        )}
        {button(
          "topup",
          <>
            AUTO-TOPUP <small>NOT CONFIGURED</small>
          </>,
        )}
        <span>
          RAIL <b>BASE USDC</b> ·{" "}
          <abbr title="human-operator product, not A2A rail">
            STRIPE: PARKED
          </abbr>
        </span>
      </footer>
      {deck && <DeckEvidence section={deck} state={s} wallet={wallet} job={job}
        time={time} money={money} button={button} badge={badge} />}
      {deck === "alerts" && (
        <section className="mc-secondary" aria-label="Alert inbox">
          <Zone icon={<Bell />} title="Alert inbox" />
          {!alerts.length && <p>{snap ? "No alerts" : "NO DATA"}</p>}
          {alerts.map((a) => (
            <article key={a.id}>
              {badge(/fail|dispute/i.test(a.kind) ? "failed" : "idle")}{" "}
              <time>{time(a.created_at)}</time>
              <p>{a.message}</p>
              <small>Agent —</small>
              {a.job_id && button("related-" + a.id, short(a.job_id))}
              {button("ack-" + a.id, a.acknowledged_at ? "Read" : "Mark read")}
            </article>
          ))}
        </section>
      )}
      {deck === "runbook" && (
        <section className="mc-secondary" aria-label="Runbook">
          <Zone icon={<Activity />} title="Runbook">
            {button("csv", "Export scorecard")}
          </Zone>
          <p>
            Pause All requests four holds. Read each acknowledgement before
            treating a lane as stopped. UNKNOWN requires checking the wallet
            executor.
          </p>
          <p>
            Use the job timeline, verifier verdict and confirmed Base
            transaction to reconcile a fee. A failed job with no confirmed
            refund transaction remains pending.
          </p>
          <p>
            House overrides are audited drafts while the escrow wallet is
            unbound. Intake requires a funded reserve and a current signed cost
            quote.
          </p>
        </section>
      )}
      </>}</DeckContent>
      </ErrorBoundary>
      </div>
      {drawer === "sections" && (
        <aside className="mc-inbox">
          <Zone icon={<Activity />} title="Workspace sections">
            {button("close", <X />)}
          </Zone>
          <div className="mc-sections">
            {Object.entries(screens).map(([id, label]) =>
              button("section-" + id, label),
            )}
          </div>
        </aside>
      )}
      {palette && (
        <aside className="mc-palette" aria-label="Command palette">
          <div>
            <Cmd size={16} />
            <input
              ref={cmdInput}
              placeholder="Find a command…"
              value={needle}
              onChange={(e) => {
                setNeedle(e.target.value);
                setCursor(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor((n) =>
                    Math.max(
                      0,
                      Math.min(
                        entries.length - 1,
                        n + (e.key === "ArrowDown" ? 1 : -1),
                      ),
                    ),
                  );
                }
                if (e.key === "Enter") void execute(entries[cursor]);
              }}
            />
            <kbd>ESC</kbd>
          </div>
          <ul>
            {entries.map((a, i) => (
              <li key={a.id} className={cursor === i ? "current" : ""}>
                {button(
                  a,
                  <>
                    <span>{a.name}</span>
                    <small>{a.off ?? "↵"}</small>
                  </>,
                )}
              </li>
            ))}
          </ul>
        </aside>
      )}
    </>
  );
}
