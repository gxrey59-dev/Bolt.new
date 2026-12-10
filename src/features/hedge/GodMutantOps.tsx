import { useState } from "react";
import { describeRevenue, nextActions, type WorkerOpportunity, type WorkerStatus } from "./godMutant";

type Decide = (input: { id: string; status: string; submissionUrl?: string; paidAmount?: number; paidReference?: string }) => Promise<string | null>;

const days = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

/** God-Mutant operations: real counts only. Every step past "found" is a person's decision with evidence. */
export function GodMutantOps({ status, decide }: { status: WorkerStatus; decide: Decide }) {
  const ops = status.ops;
  if (!ops) return null;
  const o = ops.opportunities;
  const submitted = (o.submitted ?? 0) + (o.accepted ?? 0) + (o.paid ?? 0);
  return <>
    <dl className="hd-ops-metrics" aria-label="God-Mutant operations">
      <div><dt>Worker health</dt><dd>{ops.health === "healthy" ? "Healthy" : ops.health === "stale" ? "Stale" : "Not started"}</dd><small>{ops.lastRunAt ? `Last run ${new Date(ops.lastRunAt).toLocaleTimeString()}` : "No runs yet"}</small></div>
      <div><dt>Jobs completed</dt><dd>{ops.jobs.done}</dd><small>{ops.jobs.failed} failed · {ops.jobs.recovered} recovered · last {ops.jobs.windowHours} h</small></div>
      <div><dt>Opportunities found</dt><dd>{(o.found ?? 0) + (o.approved ?? 0)}</dd><small>{o.approved ?? 0} approved · {o.skipped ?? 0} skipped · {o.expired ?? 0} expired</small></div>
      <div><dt>Applications submitted</dt><dd>{submitted}</dd><small>Marked by you, with the entry link</small></div>
      <div><dt>Revenue received</dt><dd>{describeRevenue(ops.verifiedRevenue)}</dd><small>Only with amount and payment reference</small></div>
      <div><dt>Forecast confidence</dt><dd>{status.forecast ? `± ${status.forecast.rmse.toFixed(1)}` : "Not yet"}</dd><small>{status.samples} live scans{status.samples < 5 ? "; needs 5" : ""}</small></div>
      <div><dt>Operating cost</dt><dd>$0</dd><small>{ops.operatingCost.replace(/^\$0 — /, "")}</small></div>
    </dl>
    {status.opportunities.length > 0
      ? <ul className="hd-opps" aria-label="Paid opportunities for review">{status.opportunities.map(opp => <OpportunityRow key={opp.id} opp={opp} decide={decide} />)}</ul>
      : <p className="hd-note">No open design, video or writing opportunities right now.</p>}
  </>;
}

function OpportunityRow({ opp, decide }: { opp: WorkerOpportunity; decide: Decide }) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const act = async (next: ReturnType<typeof nextActions>[number]) => {
    setError(null);
    if (next.needs === "url" && !/^https:\/\/\S{4,}$/.test(url.trim())) return setError("Paste the https link to your entry first.");
    if (next.needs === "payment" && (!(Number(amount) > 0) || reference.trim().length < 4)) return setError("Enter the amount received and the transaction or invoice id.");
    setPending(next.status);
    const failure = await decide({ id: opp.id, status: next.status,
      ...(next.needs === "url" ? { submissionUrl: url.trim() } : {}),
      ...(next.needs === "payment" ? { paidAmount: Number(amount), paidReference: reference.trim() } : {}) });
    setPending(null);
    if (failure) setError(failure);
  };
  const actions = nextActions(opp.status);
  return <li>
    <p><a href={opp.url} target="_blank" rel="noopener noreferrer">{opp.title}</a></p>
    <small>{opp.reward.toLocaleString()} {opp.token}{opp.sponsor ? ` · ${opp.sponsor}` : ""} · {days(opp.deadline)} days left · {opp.submissions} entries · {opp.fitLabel} · score {opp.score} · <strong>{opp.status}</strong></small>
    {actions.some(a => a.needs === "url") && <input aria-label={`Entry link for ${opp.title}`} placeholder="https:// link to your entry" value={url} onChange={e => setUrl(e.target.value)} />}
    {actions.some(a => a.needs === "payment") && <>
      <input aria-label={`Amount received for ${opp.title}`} inputMode="decimal" placeholder={`Amount (${opp.token})`} value={amount} onChange={e => setAmount(e.target.value)} />
      <input aria-label={`Payment reference for ${opp.title}`} placeholder="Transaction or invoice id" value={reference} onChange={e => setReference(e.target.value)} />
    </>}
    <div>{actions.map(a => <button key={a.status} type="button" className="hd-button" disabled={pending !== null} onClick={() => void act(a)}>{pending === a.status ? "Saving…" : a.label}</button>)}</div>
    {error && <p className="hd-fault" role="alert">{error}</p>}
  </li>;
}
