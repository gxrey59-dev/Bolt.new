import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowDownRight, ArrowUpRight, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { hedgeLimits, summarizePortfolio, runHedgeScenario, type HedgePortfolio } from "./model";
import { useHedgeData, type HedgeChartSymbol, type HedgeRange } from "./useHedgeData";
import { useExchangeBalances, type ExchangeReadback } from "./useExchangeBalances";
import { describeWorker, manhattanObserve, recoveryPlan, type Signal } from "./godMutant";
import { useGodMutantWorker } from "./useGodMutantWorker";
import { GodMutantOps } from "./GodMutantOps";
import { assessFundReadiness } from "./fundReadiness";
import { classifyAssetNetwork } from "./assetNetwork";
import OmegaConsole from "./OmegaConsole";
import "./hedge.css";

const pairs: [HedgeChartSymbol, string][] = [["BTCUSD", "BTC/USD"], ["ETHUSD", "ETH/USD"], ["SOLUSD", "SOL/USD"]];
const ranges: HedgeRange[] = ["7D", "30D", "90D"];
const colors = ["#ff9c4a", "#a98afa", "#78c6b2", "#74a9f0", "#dcc170", "#a39ba6"];
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const preciseUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 8 });
const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 12, minimumSignificantDigits: 1, maximumSignificantDigits: 10 });
const axis = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const timeUtc = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const dayUtc = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const amount = (v?: number | null) => v == null || !Number.isFinite(v) ? "—" : usd.format(v);
const price = (v?: number | null) => v == null || !Number.isFinite(v) ? "—" : (v >= 1 ? usd : preciseUsd).format(v);
const signed = (v?: number | null) => v != null && v > 0 ? "+" + amount(v) : amount(v);
const percent = (v?: number | null) => v == null ? "—" : v.toFixed(1) + "%";
const timestamp = (v?: string | null) => v && Number.isFinite(Date.parse(v)) ? timeUtc.format(new Date(v)) : null;

function PricePlot({ points, label }: { points: { at: number; price: number }[]; label: string }) {
  const uid = useId();
  const [focus, setFocus] = useState<number | null>(null);
  const first = points[0];
  const last = points[points.length - 1];
  const current = points[focus ?? points.length - 1] ?? last;
  const extreme = points.reduce(([lower, upper], item) => [Math.min(lower, item.price), Math.max(upper, item.price)], [first.price, first.price]);
  const pad = Math.max((extreme[1] - extreme[0]) * 0.12, first.price * 0.002);
  const min = Math.max(0, extreme[0] - pad);
  const max = extreme[1] + pad;
  const x = (at: number) => 48 + ((at - first.at) / (last.at - first.at)) * 632;
  const y = (p: number) => 157 - ((p - min) / (max - min)) * 134;
  const path = points.map((p, i) => (i ? "L" : "M") + x(p.at).toFixed(2) + "," + y(p.price).toFixed(2)).join(" ");
  const area = path + ` L ${x(last.at)},157 L ${x(first.at)},157 Z`;
  const delta = ((last.price - first.price) / first.price) * 100;
  const datePoints = [first, points[Math.floor((points.length - 1) / 2)], last];
  return <>
    <div className="hd-tape">
      <div className="hd-quote">
        <span>{label} daily close</span>
        <strong>{price(current.price)}</strong>
      </div>
      <div className="hd-chart-caption">
        <small>{dayUtc.format(new Date(current.at))} · UTC</small>
        <span className={delta >= 0 ? "hd-up" : "hd-down"}>
          {delta >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
          {delta > 0 ? "+" : ""}{percent(delta)} in range
        </span>
      </div>
    </div>
    <svg className="hd-plot" viewBox="0 0 710 188" role="img" aria-label={`${label} daily closing price chart`}
      onPointerMove={event => {
        if (event.pointerType === "touch") return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (!rect.width) return;
        const inChart = (event.clientX - rect.left) / rect.width * 710;
        const t = first.at + Math.max(0, Math.min(1, (inChart - 48) / 632)) * (last.at - first.at);
        const index = points.reduce((best, p, i) => Math.abs(p.at - t) < Math.abs(points[best].at - t) ? i : best, 0);
        setFocus(index);
      }}>
      <defs><linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor="var(--hd-signal)" stopOpacity=".27" />
        <stop offset="100%" stopColor="var(--hd-signal)" stopOpacity="0" />
      </linearGradient></defs>
      {[1, 2 / 3, 1 / 3, 0].map(mark => {
        const v = min + (max - min) * mark;
        return <g key={mark}>
          <line x1="48" x2="680" y1={y(v)} y2={y(v)} className="hd-gridline" />
          <text x="40" y={y(v) + 4} textAnchor="end">{axis.format(v)}</text>
        </g>;
      })}
      <path d={area} fill={`url(#${uid})`} />
      <path d={path} fill="none" className="hd-price-line" />
      <line x1={x(current.at)} x2={x(current.at)} y1="18" y2="157" className="hd-crosshair" />
      <circle cx={x(current.at)} cy={y(current.price)} r="4.5" className="hd-point" />
      {datePoints.map((point, i) =>
        <text key={i} x={x(point.at)} y="178" textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>{dayUtc.format(new Date(point.at))}</text>
      )}
    </svg>
    <div className="hd-scan">
      <span>Inspect close</span>
      <input type="range" aria-label="Inspect chart point" aria-valuetext={`${dayUtc.format(new Date(current.at))}, ${price(current.price)}`}
        min="0" max={points.length - 1} value={focus ?? points.length - 1} onChange={e => setFocus(e.target.valueAsNumber)} />
    </div>
  </>;
}

function Allocation({ portfolio }: { portfolio: HedgePortfolio }) {
  const marked = portfolio.positions.filter(p => p.valueUsd != null && p.valueUsd > 0).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  const top = marked.slice(0, 5).map(p => ({ asset: p.asset, value: p.valueUsd ?? 0 }));
  if (marked.length > 5) top.push({ asset: "Other marked", value: marked.slice(5).reduce((sum, p) => sum + (p.valueUsd ?? 0), 0) });
  const total = top.reduce((sum, p) => sum + p.value, 0);
  let offset = 0;
  const stops = top.map((p, i) => {
    const start = offset;
    offset = i === top.length - 1 ? 100 : offset + p.value / total * 100;
    return `${colors[i]} ${start}% ${offset}%`;
  });
  return <section className="hd-section hd-allocation" aria-labelledby="hd-allocation">
    <div className="hd-section-head"><h3 id="hd-allocation">Asset allocation</h3><span>USD-marked</span></div>
    {total > 0 ? <div className="hd-allocation-layout">
      <div className="hd-ring" style={{ background: `conic-gradient(${stops.join(",")})` }} aria-hidden="true">
        <div><small>MARKED</small><strong>{amount(total)}</strong></div>
      </div>
      <ul className="hd-allocation-key">{top.map(({ asset, value }, i) => <li key={asset}>
        <span><i style={{ background: colors[i] }} aria-hidden="true" />{asset}</span><b>{percent(value / total * 100)}</b>
      </li>)}</ul>
    </div> : <p className="hd-empty-small">No marked holdings to allocate.</p>}
    {!portfolio.complete && portfolio.unpricedAssets.length > 0 && <p className="hd-note">Unpriced holdings are excluded from this breakdown.</p>}
  </section>;
}

function ExchangeBalancePanel({ readbacks, error }: { readbacks: ExchangeReadback[]; error: string | null }) {
  const label = (exchange: ExchangeReadback["exchange"]) => exchange === "coinbase" ? "Coinbase" : exchange;
  return <section className="hd-section hd-exchange-balances" aria-labelledby="hd-exchange-balances">
    <div className="hd-section-head"><h3 id="hd-exchange-balances">Exchange balances</h3><span>Stage 1 · read only</span></div>
    <p className="hd-note">Server-side operator authorization. Amounts are returned as exact decimal strings; no simulated fallback is used.</p>
    {error && <p className="hd-fault" role="status">{error}</p>}
    <div className="hd-exchange-grid">{readbacks.map(readback => <div className="hd-exchange-card" key={readback.exchange}>
      <div className="hd-section-head"><strong>{label(readback.exchange)}</strong><span className={readback.status === "ready" ? "hd-up" : "hd-down"}>{readback.status === "ready" ? "Available" : "Unavailable"}</span></div>
      {readback.status === "ready" ? readback.balances.length ? <div className="hd-table-wrap"><table><thead><tr><th scope="col">Asset</th><th scope="col">Free</th><th scope="col">Locked</th><th scope="col">Total</th></tr></thead><tbody>{readback.balances.map(balance => <tr key={`${readback.exchange}-${balance.asset}`}><th scope="row">{balance.asset}</th><td>{balance.free}</td><td>{balance.locked}</td><td>{balance.total}</td></tr>)}</tbody></table></div> : <p className="hd-empty-small">No nonzero balances.</p> : <p className="hd-fault">{readback.reason ?? "Balance readback unavailable."}</p>}
    </div>)}</div>
  </section>;
}

function FundReadinessPanel({ balanceReadback }: { balanceReadback: "verified" | "unavailable" | "stale" }) {
  const readiness = assessFundReadiness({
    liveMode: false,
    killSwitch: false,
    scannerScheduled: false,
    maxPositionPct: null,
    maxDailyLossPct: null,
    balanceReadback,
    escrowReadback: "unverified",
    investorAccounting: false,
    custodyControls: false,
  });
  const sei = classifyAssetNetwork("SEIUSDT");
  return <section className="hd-section" aria-labelledby="hd-fund-readiness">
    <div className="hd-section-head"><h3 id="hd-fund-readiness">Fund operations readiness</h3><span>{readiness.mode.replace("_", " ")}</span></div>
    <p className="hd-note">{readiness.disclaimer}</p>
    <div className="hd-exchange-grid">
      {readiness.items.map(item => <div className="hd-exchange-card" key={item.id}>
        <div className="hd-section-head"><strong>{item.label}</strong><span className={item.state === "ready" ? "hd-up" : item.state === "unverified" ? "hd-simulation" : "hd-down"}>{item.state}</span></div>
        <p className="hd-note">{item.detail}</p>
      </div>)}
    </div>
    <p className="hd-note"><strong>SEIUSDT:</strong> {sei.note}</p>
  </section>;
}

export default function HedgeDesk({ onRailPolicy }: { onRailPolicy: () => void }) {
  const [symbol, setSymbol] = useState<HedgeChartSymbol>("BTCUSD");
  const [range, setRange] = useState<HedgeRange>("30D");
  const [reduction, setReduction] = useState("0");
  const [shock, setShock] = useState("-10");
  const [cost, setCost] = useState("0");
  const { account, quotes, market, refresh } = useHedgeData(symbol, range);
  const exchangeBalances = useExchangeBalances();
  const portfolio = useMemo(() => summarizePortfolio(account.data?.balances ?? null, quotes.data?.marks ?? []), [account.data, quotes.data]);
  const scenario = runHedgeScenario(portfolio, {
    reductionPct: reduction.trim() === "" ? NaN : Number(reduction),
    shockPct: shock.trim() === "" ? NaN : Number(shock),
    costBps: cost.trim() === "" ? NaN : Number(cost),
  });
  const label = pairs.find(pair => pair[0] === symbol)?.[1] ?? symbol;
  const busy = [account, quotes, market].some(source => source.status === "loading");
  const stale = account.stale || quotes.stale;
  const accountStamp = timestamp(account.data?.asOf);
  const quoteStamp = timestamp(quotes.data?.asOf);
  const marketPoints = market.data?.symbol === symbol ? market.data.points : [];
  return <section className="hd" aria-labelledby="hedge-desk-title">
    <header className="hd-header">
      <div><h2 id="hedge-desk-title">Hedge Desk</h2><p>Spot exposure, market history and cash-reduction scenarios.</p></div>
      <div className="hd-header-tools">
        <button type="button" className="hd-button" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event("rise:open-hedge-powers"))}>Hedge powers</button>
        <button type="button" className="hd-button hd-refresh" onClick={() => { refresh(); exchangeBalances.refresh(); }} disabled={busy} aria-label="Refresh hedge data">
          <RefreshCw size={14} aria-hidden="true" /> <span>{busy ? "Refreshing" : "Refresh"}</span>
        </button>
        <button type="button" className="hd-button hd-low" onClick={onRailPolicy}>Rail policy <ArrowDown size={14} aria-hidden="true" /></button>
      </div>
    </header>

    <div className="hd-status" role="status">
      <span className="hd-readonly"><ShieldCheck size={15} aria-hidden="true" /> Read only</span>
      <span>{account.status === "loading" && !account.data ? "Reading Coinbase account…" : !portfolio.balanceAvailable ? "Spot account unavailable" : account.stale ? "Stale account snapshot" : "Coinbase account"}</span>
      {accountStamp && <span>Balances · {accountStamp}</span>}
      {quoteStamp && <span>{quotes.stale ? "Stale price marks" : "USD price marks"} · {quoteStamp}</span>}
    </div>
    {account.error && (!portfolio.balanceAvailable || account.stale) && <p className="hd-fault">{account.error}</p>}
    {quotes.error && <p className="hd-fault">{quotes.error}</p>}
    <dl className="hd-metrics">
      <div className="hd-primary"><dt>{portfolio.complete ? "Spot portfolio value" : "Marked subtotal"}</dt><dd>{amount(portfolio.totalValueUsd ?? portfolio.knownValueUsd)}</dd><small>{portfolio.complete ? "Linked account only" : portfolio.unpricedAssets.length ? `${portfolio.unpricedAssets.length} unpriced · excluded` : "No balance readback"}</small></div>
      <div><dt>Marked non-cash exposure</dt><dd>{amount(portfolio.pricedExposureUsd)}</dd><small>Includes locked balances</small></div>
      <div><dt>Eligible to reduce</dt><dd>{amount(portfolio.eligibleExposureUsd)}</dd><small>Free, USD-marked assets</small></div>
      <div><dt>USD cash</dt><dd>{amount(portfolio.cashUsd)}</dd><small>Stablecoins shown as assets</small></div>
    </dl>

    <div className="hd-grid hd-market-grid">
      <section className="hd-section hd-market" aria-labelledby="hd-market">
        <div className="hd-section-head"><h3 id="hd-market">Market price history</h3>
          <div className="hd-segments" aria-label="History range" role="group">
            {ranges.map(item => <button key={item} type="button" aria-pressed={range === item} onClick={() => setRange(item)}>{item}</button>)}
          </div>
        </div>
        <div className="hd-market-pairs">
          <div className="hd-segments hd-pairs" aria-label="Market asset" role="group">
            {pairs.map(([item, name]) => <button key={item} type="button" aria-pressed={symbol === item} onClick={() => setSymbol(item)}>{name}</button>)}
          </div>
          <span>Coinbase · daily closes</span>
        </div>
        {marketPoints.length >= 2
          ? <PricePlot key={`${symbol}-${range}-${marketPoints.length}-${marketPoints[marketPoints.length - 1].at}`} points={marketPoints} label={label} />
          : <div className="hd-chart-empty" aria-live="polite"><p>{market.status === "loading" ? "Loading market history…" : market.error ?? "Not enough published daily closes to chart."}</p></div>}
        <p className="hd-note">{market.stale ? "Stale market history. " : ""}Coinbase daily closes. This is market price history, not portfolio performance.</p>
      </section>
      <Allocation portfolio={portfolio} />
    </div>

    <div className="hd-grid hd-analysis-grid">
      <section className="hd-section hd-holdings" aria-labelledby="hd-holdings">
        <div className="hd-section-head"><h3 id="hd-holdings">Holdings</h3><span>{portfolio.balanceAvailable ? `${portfolio.positions.length} assets` : "Unavailable"}</span></div>
        {portfolio.positions.length ? <div className="hd-table-wrap">
          <table><thead><tr><th scope="col">Asset</th><th scope="col">Quantity</th><th scope="col">USD mark</th><th scope="col">Value</th></tr></thead>
          <tbody>{portfolio.positions.map(p => <tr key={p.asset}>
            <th scope="row">{p.asset}</th>
            <td>{qty.format(p.quantity)}{p.locked > 0 && <small><LockKeyhole size={11} aria-hidden="true" /> {qty.format(p.locked)} locked</small>}</td>
            <td>{p.priceUsd == null ? "Unpriced" : price(p.priceUsd)}</td>
            <td>{amount(p.valueUsd)}</td>
          </tr>)}</tbody></table>
        </div> : <p className="hd-empty-small">{portfolio.balanceAvailable ? "No nonzero balances on the linked spot account." : "Holdings will appear when the linked spot account responds."}</p>}
        <p className="hd-note">Spot balances only. Wallets, cost basis and hedge returns are not inferred.</p>
      </section>

      <section className="hd-section hd-scenario" aria-labelledby="hd-scenario">
        <div className="hd-section-head"><h3 id="hd-scenario">Stress test</h3><span className="hd-simulation">What-if only</span></div>
        <p>Compare holding through a price shock with hypothetically moving part of the eligible exposure to USD.</p>
        <div className="hd-scenario-inputs">
          <label>Exposure reduction (%)<input type="number" min={hedgeLimits.reductionPct[0]} max={hedgeLimits.reductionPct[1]} step="1" value={reduction} onChange={e => setReduction(e.target.value)} /></label>
          <label>Market shock (%)<input type="number" min={hedgeLimits.shockPct[0]} max={hedgeLimits.shockPct[1]} step="1" value={shock} onChange={e => setShock(e.target.value)} /></label>
          <label>Estimated cost (bps)<input type="number" min={hedgeLimits.costBps[0]} max={hedgeLimits.costBps[1]} step="1" value={cost} onChange={e => setCost(e.target.value)} /></label>
        </div>
        {scenario.ok ? <dl className="hd-scenario-results">
          <div><dt>Baseline P&amp;L</dt><dd>{signed(scenario.baselinePnlUsd)}</dd></div>
          <div><dt>Scenario P&amp;L</dt><dd>{signed(scenario.proposalPnlUsd)}</dd></div>
          <div><dt>Exposure reduced</dt><dd>{amount(scenario.convertedUsd)}</dd></div>
          <div><dt>Remaining marked exposure</dt><dd>{amount(scenario.remainingExposureUsd)}</dd></div>
          <div><dt>Estimated cost</dt><dd>{amount(scenario.conversionCostUsd)}</dd></div>
          <div className="hd-difference"><dt>Scenario difference</dt><dd className={scenario.differenceUsd >= 0 ? "hd-up" : "hd-down"}>{signed(scenario.differenceUsd)}</dd></div>
        </dl> : <p className="hd-empty-small" role="status">{scenario.reason}</p>}
        <p className="hd-note">
          {scenario.ok && scenario.partial ? "Partial model. Unpriced assets are excluded. " : ""}
          {stale ? "Uses stale data. " : ""}Locked balances stay exposed. The same shock is applied to each marked non-USD asset. The only modeled execution cost is the bps input.
        </p>
      </section>
    </div>

    {/* Exchange diagnostics sit below the portfolio, so price and holdings lead on a phone. */}
    <OmegaConsole exchanges={exchangeBalances.data?.exchanges ?? []} status={exchangeBalances.status} fetchedAt={exchangeBalances.data?.fetchedAt} refresh={exchangeBalances.refresh} />
    <ExchangeBalancePanel readbacks={exchangeBalances.data?.exchanges ?? []} error={exchangeBalances.error} />
    <FundReadinessPanel balanceReadback={account.stale ? "stale" : account.status === "ready" ? "verified" : "unavailable"} />
    <GodMutantPanel exchangeBalances={exchangeBalances} />
  </section>;
}

function GodMutantPanel({ exchangeBalances }: { exchangeBalances: ReturnType<typeof useExchangeBalances> }) {
  const worker = useGodMutantWorker();
  const fetchedAt = exchangeBalances.data ? Date.parse(exchangeBalances.data.fetchedAt) : NaN;
  const signals: Signal[] = (["coinbase"] as const).map(id => ({
    id,
    status: exchangeBalances.status === "ready" ? exchangeBalances.data?.exchanges.find(e => e.exchange === id)?.status ?? "unavailable" : exchangeBalances.status,
    stale: !Number.isFinite(fetchedAt) || Date.now() - fetchedAt > 120_000,
  }));
  const state = manhattanObserve(signals);
  const jobs = recoveryPlan(signals);
  return <section className="hd-section" aria-label="Legion and Manhattan">
    <div className="hd-section-head"><h3>GOD-MUTANT · Legion × Manhattan</h3><span>Read-only intelligence</span></div>
    <p role="status">Manhattan: {state.ready ? "All exchange feeds ready" : "Blocked: " + state.blocked.join(", ")}</p>
    <p>Legion recovery queue: {jobs.length ? jobs.map(j => j.id).join(", ") : "No recovery required"}</p>
    <button type="button" className="hd-button" disabled={!jobs.length || exchangeBalances.status === "loading"} onClick={exchangeBalances.refresh}>Retry exchange readbacks</button>
    <p aria-live="polite">{worker.data ? describeWorker(worker.data) : worker.status === "loading" ? "Reading Legion worker…" : "Legion worker status is unavailable."}</p>
    {worker.data && <GodMutantOps status={worker.data} decide={worker.decide} />}
    {worker.data && worker.data.leads.length > 0 && <ul className="hd-note" aria-label="Opportunity leads for human review">
      {worker.data.leads.map(lead => <li key={lead.slug}>{lead.title} — {lead.reward.toLocaleString()} {lead.token} listed, due {new Date(lead.deadline).toLocaleDateString()}</li>)}
    </ul>}
    <p className="hd-note">Recovery planning and public-listing scouting only. Opportunities are for your review; eligibility and terms are unverified until you read the listing. The system never applies, submits, trades, spends or transfers.</p>
  </section>;
}

