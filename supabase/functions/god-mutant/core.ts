// God-Mutant server worker: one zero-cost scout job per hour, claimed with a
// lease in Postgres. Pure orchestration; storage and the scout are injected.
export type Claim = { attempts: number };
export type ScoutLead = { slug: string; title: string; token: string; reward: number; deadline: string };
export type ScoutScan = {
  mode: "live" | "stale" | "unavailable";
  observedAt?: number;
  reason?: string;
  results: { leads: ScoutLead[] };
  rows?: unknown[];
};
export type Opportunity = { externalId: string; score: number } & Record<string, unknown>;
export type FindOpportunities = (rows: unknown[], now: number) => Opportunity[];
export type CheckpointStore = { read(): Promise<unknown>; write(record: unknown): Promise<void> };
export type Store = {
  claim(id: string, kind: "scout"): Promise<Claim | null>;
  finish(input: {
    id: string; attempt: number; ok: boolean; result: unknown; error: string | null;
    observedAt: string | null; leadCount: number | null;
  }): Promise<boolean>;
  checkpoint: CheckpointStore;
  recordOpportunities(rows: Opportunity[]): Promise<number>;
};
export type RunScout = (options: { checkpoint: CheckpointStore; now: () => number }) => Promise<ScoutScan>;
export type TickResult =
  | { id: string; status: "skipped" }
  | { id: string; status: "done"; leads: number; opportunities: number; observedAt: string }
  | { id: string; status: "failed"; error: string; recorded: boolean };

const HOUR = 3_600_000;
export const MAX_LEADS_STORED = 25;

export function scoutJobId(now: number): string {
  return `scout-${Math.floor(now / HOUR)}`;
}

/**
 * Only a live read completes the job: a stale checkpoint is a fallback for
 * display, not new evidence, so it fails the attempt and the next tick retries.
 */
export async function runTick(
  store: Store, runScout: RunScout, now: () => number = Date.now, findOpportunities: FindOpportunities = () => [],
): Promise<TickResult> {
  const id = scoutJobId(now());
  const claim = await store.claim(id, "scout");
  if (!claim) return { id, status: "skipped" };
  try {
    const scan = await runScout({ checkpoint: store.checkpoint, now });
    if (scan.mode !== "live" || typeof scan.observedAt !== "number") {
      throw new Error(`Live source unavailable${scan.reason ? `: ${scan.reason}` : ""}`);
    }
    const observedAt = new Date(scan.observedAt).toISOString();
    const leads = scan.results.leads;
    // Human-eligible paid work for RISE skills, from the same live read. Recording is part
    // of the job: if it fails, the attempt fails and the next tick retries.
    const opportunities = findOpportunities(scan.rows ?? [], scan.observedAt);
    if (opportunities.length) await store.recordOpportunities(opportunities);
    const recorded = await store.finish({
      id, attempt: claim.attempts, ok: true, error: null, observedAt, leadCount: leads.length,
      result: { observedAt, leadCount: leads.length, leads: leads.slice(0, MAX_LEADS_STORED), opportunities: opportunities.length },
    });
    if (!recorded) throw new Error("Lease expired before the result was recorded");
    return { id, status: "done", leads: leads.length, opportunities: opportunities.length, observedAt };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const recorded = await store.finish({ id, attempt: claim.attempts, ok: false, result: null, error: message, observedAt: null, leadCount: null })
      .catch(() => false);
    return { id, status: "failed", error: message, recorded };
  }
}
