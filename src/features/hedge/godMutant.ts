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
