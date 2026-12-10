import assert from "node:assert/strict";
import { test } from "node:test";
import { runTick, scoutJobId, MAX_LEADS_STORED, type Store } from "./core.ts";
import { runScout } from "../../../scripts/rise-soldiers.mjs";
import { designOpportunities } from "../../../scripts/opportunity-scout.mjs";

const NOW = Date.UTC(2026, 11, 10, 14, 20);

function memoryStore(claimable = true) {
  const calls: { finish: unknown[]; claim: string[]; opportunities: unknown[][] } = { finish: [], claim: [], opportunities: [] };
  let record: unknown = null;
  const store: Store = {
    claim: async id => { calls.claim.push(id); return claimable ? { attempts: 2 } : null; },
    finish: async input => { calls.finish.push(input); return true; },
    checkpoint: { read: async () => record, write: async next => { record = next; } },
    recordOpportunities: async rows => { calls.opportunities.push(rows); return rows.length; },
  };
  return { store, calls, record: () => record };
}

const listing = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug, title: `Bounty ${slug}`, token: "USDC", rewardAmount: 500, status: "OPEN", isWinnersAnnounced: false,
  agentAccess: "AGENT_ALLOWED", deadline: new Date(NOW + 5 * 86_400_000).toISOString(), ...extra,
});
const feed = (rows: unknown[]) => (async () => Response.json(rows)) as typeof fetch;
const down = (async () => new Response("down", { status: 404 })) as typeof fetch;
const scoutWith = (fetchImpl: typeof fetch) => (options: Parameters<typeof runScout>[0]) =>
  runScout({ ...options, fetchImpl, wait: async () => {} });

test("one job id per UTC hour", () => {
  assert.equal(scoutJobId(NOW), scoutJobId(NOW + 30 * 60_000));
  assert.notEqual(scoutJobId(NOW), scoutJobId(NOW + 60 * 60_000));
});

test("an already-claimed hour is skipped without running the scout", async () => {
  const { store, calls } = memoryStore(false);
  let ran = false;
  const result = await runTick(store, async () => { ran = true; throw new Error("unreachable"); }, () => NOW);
  assert.deepEqual(result, { id: scoutJobId(NOW), status: "skipped" });
  assert.equal(ran, false);
  assert.equal(calls.finish.length, 0);
});

test("a live scan completes the claim it was given and saves the checkpoint", async () => {
  const { store, calls, record } = memoryStore();
  const rows = [listing("alpha"), listing("beta", { agentAccess: "HUMAN_ONLY" }), ...Array.from({ length: 30 }, (_, i) => listing(`lead-${i}`))];
  const result = await runTick(store, scoutWith(feed(rows)), () => NOW);
  assert.equal(result.status, "done");
  assert.equal((result as { leads: number }).leads, 31);
  const finish = calls.finish[0] as { attempt: number; ok: boolean; leadCount: number; result: { leads: unknown[] } };
  assert.equal(finish.attempt, 2, "the attempt number is the fencing token");
  assert.equal(finish.ok, true);
  assert.equal(finish.leadCount, 31);
  assert.equal(finish.result.leads.length, MAX_LEADS_STORED);
  assert.equal((record() as { rows: unknown[] }).rows.length, 31);
});

test("a feed outage falls back to the checkpoint but fails the attempt so the next tick retries", async () => {
  const { store, calls } = memoryStore();
  await runTick(store, scoutWith(feed([listing("alpha")])), () => NOW);
  const result = await runTick(store, scoutWith(down), () => NOW + 60_000);
  assert.equal(result.status, "failed");
  assert.match((result as { error: string }).error, /Live source unavailable: feed returned HTTP 404/);
  assert.deepEqual(calls.finish.map(call => (call as { ok: boolean }).ok), [true, false]);
});

test("a lost lease is reported, never silently counted", async () => {
  const { store } = memoryStore();
  store.finish = async () => false;
  const result = await runTick(store, scoutWith(feed([listing("alpha")])), () => NOW);
  assert.deepEqual({ status: result.status, recorded: (result as { recorded: boolean }).recorded }, { status: "failed", recorded: false });
  assert.match((result as { error: string }).error, /Lease expired/);
});

test("human-eligible design work from the same live read is scored and recorded", async () => {
  const { store, calls } = memoryStore();
  const rows = [
    listing("agent-alpha"),
    listing("poster-contest", { title: "Poster design contest", agentAccess: "HUMAN_ONLY", _count: { Submission: 40 } }),
    listing("build-thing", { title: "Build a DEX router", agentAccess: "HUMAN_ONLY" }),
  ];
  const result = await runTick(store, scoutWith(feed(rows)), () => NOW, designOpportunities);
  assert.deepEqual({ status: result.status, opportunities: (result as { opportunities: number }).opportunities }, { status: "done", opportunities: 1 });
  assert.deepEqual(calls.opportunities[0].map(o => (o as { externalId: string }).externalId), ["poster-contest"]);
});

test("a failed opportunity write fails the attempt so it is retried", async () => {
  const { store } = memoryStore();
  store.recordOpportunities = async () => { throw new Error("db down"); };
  const rows = [listing("poster-contest", { title: "Poster design contest", agentAccess: "HUMAN_ONLY" })];
  const result = await runTick(store, scoutWith(feed(rows)), () => NOW, designOpportunities);
  assert.deepEqual({ status: result.status, error: (result as { error: string }).error }, { status: "failed", error: "db down" });
});
