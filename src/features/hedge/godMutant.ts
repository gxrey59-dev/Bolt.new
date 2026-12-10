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
export type WorkerStatus = {
  latest: { id: string; status: "queued" | "running" | "done" | "failed"; attempts: number; error: string | null; updatedAt: string } | null;
  leads: WorkerLead[];
  samples: number;
  forecast: { estimate: number; rmse: number; samples: number } | null;
};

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
  return { latest, leads: leads.slice(0, 5), samples: body.samples as number, forecast: validForecast };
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
