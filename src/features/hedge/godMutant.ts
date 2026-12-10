export type Signal = { id: string; status: "ready" | "unavailable" | "loading"; stale: boolean };
export type Job = { id: string; capability: string; priority: number; dependencies: string[]; cost: number };
export const capabilities = ["observe", "reconcile", "recover", "analyze"] as const;
export function legionPlan(jobs: Job[], completed: string[], limit = 4) {
  if (!Number.isInteger(limit) || limit < 0 || limit > 16) throw new Error("Invalid worker limit");
  const seen = new Set<string>();
  return [...jobs].sort((a,b) => b.priority-a.priority || a.id.localeCompare(b.id)).filter(j => {
    if (!j.id || seen.has(j.id) || completed.includes(j.id) || j.cost !== 0 || !Number.isFinite(j.priority) || !capabilities.some(c => c === j.capability) || !j.dependencies.every(d => completed.includes(d))) return false;
    seen.add(j.id); return true;
  }).slice(0,limit);
}
export function manhattanObserve(signals: Signal[]) {
  const blocked = signals.filter(s => s.status !== "ready" || s.stale).map(s => s.id);
  return { ready: signals.length > 0 && blocked.length === 0, blocked, observed: signals.length };
}
export function recoveryPlan(signals: Signal[]) {
  return legionPlan(signals.filter(s => s.status === "unavailable" || s.stale).map(s => ({id: s.id, capability:"recover", priority: 1, dependencies: [], cost: 0})), []);
}

export type WorkerLead = { slug: string; title: string; token: string; reward: number; deadline: string };
export type OpportunityStatus = "found" | "approved" | "submitted" | "accepted";
export type WorkerOpportunity = {
  id: string; url: string; title: string; sponsor: string | null; reward: number; token: string; deadline: string;
  submissions: number; fitLabel: string | null; score: number; status: OpportunityStatus; submissionUrl: string | null;
};
export type WorkerOps = {
  health: "healthy" | "stale" | "not-started";
  lastRunAt: string | null;
  jobs: { done: number; failed: number; recovered: number; windowHours: number };
  opportunities: Record<string, number>;
  verifiedRevenue: Record<string, number>;
  operatingCost: string;
};
export type WorkerStatus = {
  latest: { id: string; status: "queued" | "running" | "done" | "failed"; attempts: number; error: string | null; updatedAt: string } | null;
  leads: WorkerLead[];
  samples: number;
  forecast: { estimate: number; rmse: number; samples: number } | null;
  ops: WorkerOps | null;
  opportunities: WorkerOpportunity[];
};

const openStates = new Set(["found", "approved", "submitted", "accepted"]);
const count = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;

function parseOps(raw: unknown): WorkerOps | null {
  const ops = raw as WorkerOps | null;
  if (!ops || !["healthy", "stale", "not-started"].includes(ops.health) || typeof ops.operatingCost !== "string") return null;
  const jobs = ops.jobs;
  if (!jobs || ![jobs.done, jobs.failed, jobs.recovered, jobs.windowHours].every(count)) return null;
  if (typeof ops.opportunities !== "object" || !Object.values(ops.opportunities ?? {}).every(count)) return null;
  const revenue = Object.fromEntries(Object.entries(ops.verifiedRevenue ?? {}).filter(([token, amount]) => /^[A-Z0-9]{1,12}$/.test(token) && Number.isFinite(amount) && amount > 0));
  return { ...ops, verifiedRevenue: revenue };
}

function parseOpportunities(raw: unknown): WorkerOpportunity[] {
  if (!Array.isArray(raw)) return [];
  return (raw as WorkerOpportunity[]).filter(o => typeof o?.id === "string" && /^https:\/\//.test(o.url) && typeof o.title === "string"
    && Number.isFinite(o.reward) && Number.isFinite(o.score) && openStates.has(o.status) && !Number.isNaN(Date.parse(o.deadline))
    && typeof o.token === "string" && count(o.submissions)).slice(0, 15);
}

const jobStates = new Set(["queued", "running", "done", "failed"]);

/** Validates the god-mutant status payload; null when anything is malformed. */
export function parseWorkerStatus(raw: unknown): WorkerStatus | null {
  const body = raw as Record<string, unknown> | null;
  if (!body || body.ok !== true || !Array.isArray(body.leads) || !Number.isInteger(body.samples)) return null;
  const latest = body.latest as WorkerStatus["latest"];
  if (latest !== null && (typeof latest?.id !== "string" || !jobStates.has(latest.status) || !Number.isInteger(latest.attempts))) return null;
  const leads = (body.leads as WorkerLead[]).filter(lead => typeof lead?.slug === "string" && typeof lead.title === "string"
    && typeof lead.token === "string" && Number.isFinite(lead.reward) && !Number.isNaN(Date.parse(lead.deadline)));
  const forecast = body.forecast as WorkerStatus["forecast"];
  const validForecast = forecast && [forecast.estimate, forecast.rmse, forecast.samples].every(Number.isFinite) ? forecast : null;
  return { latest, leads: leads.slice(0, 5), samples: body.samples as number, forecast: validForecast,
    ops: parseOps(body.ops), opportunities: parseOpportunities(body.opportunities) };
}

export function describeWorker(status: WorkerStatus): string {
  if (!status.latest) return "Legion worker has not run yet.";
  const { id, status: state, attempts, error } = status.latest;
  const base = `Legion worker ${id}: ${state}${attempts > 1 ? ` (attempt ${attempts} of 3)` : ""}`;
  if (state === "failed") return `${base} — ${error ?? "failed"}`;
  if (!status.forecast) return `${base}. ${status.samples} live scan${status.samples === 1 ? "" : "s"} recorded; a trend needs 5.`;
  const { estimate, rmse } = status.forecast;
  return `${base}. Next-scan lead estimate ${Math.max(0, estimate).toFixed(1)} ± ${rmse.toFixed(1)} from ${status.samples} scans.`;
}

/** Next steps a person may take for an opportunity; the worker itself never moves past "found". */
export function nextActions(status: OpportunityStatus): { status: "approved" | "skipped" | "submitted" | "accepted" | "paid"; label: string; needs?: "url" | "payment" }[] {
  switch (status) {
    case "found": return [{ status: "approved", label: "Approve" }, { status: "skipped", label: "Skip" }];
    case "approved": return [{ status: "submitted", label: "Mark submitted", needs: "url" }, { status: "skipped", label: "Skip" }];
    case "submitted": return [{ status: "accepted", label: "Mark accepted" }, { status: "skipped", label: "Not selected" }];
    case "accepted": return [{ status: "paid", label: "Record payment", needs: "payment" }];
  }
}

export function describeRevenue(revenue: Record<string, number>): string {
  const entries = Object.entries(revenue);
  return entries.length ? entries.map(([token, amount]) => `${amount.toLocaleString()} ${token}`).join(" + ") : "0 — nothing verified paid yet";
}
