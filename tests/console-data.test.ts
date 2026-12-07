import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  readConsoleSnapshot,
  selectAuditLog,
  selectFactions,
  selectPaperTrades,
  type SnapshotRpcClient,
} from "../src/lib/consoleData.ts";

/* consoleData.ts has no imports of its own, so it can be imported directly.
   The fake client records every RPC name it is asked for. */

function fakeClient(
  data: unknown,
  error: { message?: string } | null = null,
): { client: SnapshotRpcClient; calls: string[] } {
  const calls: string[] = [];
  const client: SnapshotRpcClient = {
    rpc: (fn: string) => {
      calls.push(fn);
      return Promise.resolve({ data, error });
    },
  };
  return { client, calls };
}

test("readConsoleSnapshot calls only rise_console_snapshot and returns the snapshot", async () => {
  const snapshot = { lanes: {}, agents: [], alerts: [], asOf: "2026-12-06T00:00:00Z" };
  const { client, calls } = fakeClient(snapshot);
  const read = await readConsoleSnapshot(client);
  assert.deepEqual(calls, ["rise_console_snapshot"]);
  assert.equal(read.ok, true);
  if (read.ok) assert.deepEqual(read.snapshot, snapshot);
});

test("readConsoleSnapshot returns { ok: false, reason } on RPC error, null data, and throws — never fake data", async () => {
  const { client: errorClient } = fakeClient(null, { message: "Operator required" });
  const onError = await readConsoleSnapshot(errorClient);
  assert.equal(onError.ok, false);
  if (!onError.ok) assert.match(onError.reason, /Operator required/);

  const { client: nullClient } = fakeClient(null);
  const onNull = await readConsoleSnapshot(nullClient);
  assert.equal(onNull.ok, false);
  if (!onNull.ok) assert.match(onNull.reason, /no snapshot/);

  const throwing: SnapshotRpcClient = {
    rpc: () => Promise.reject(new Error("network down")),
  };
  const onThrow = await readConsoleSnapshot(throwing);
  assert.equal(onThrow.ok, false);
  if (!onThrow.ok) assert.match(onThrow.reason, /network down/);
});

test("selectors return the array when present, [] when absent or null, and never throw", () => {
  const present = {
    factions: [{ id: "a" }, { id: "b" }],
    paper_trades: [{ id: 1 }],
    audit_log: [{ message: "paused" }],
  };
  assert.deepEqual(selectFactions(present), present.factions);
  assert.deepEqual(selectPaperTrades(present), present.paper_trades);
  assert.deepEqual(selectAuditLog(present), present.audit_log);

  /* The current RPC returns no factions/paper_trades/audit_log keys at all. */
  const currentShape = { lanes: {}, agents: [], alerts: [], asOf: "2026-12-06" };
  assert.deepEqual(selectFactions(currentShape), []);
  assert.deepEqual(selectPaperTrades(currentShape), []);
  assert.deepEqual(selectAuditLog(currentShape), []);

  assert.deepEqual(selectFactions(null), []);
  assert.deepEqual(selectPaperTrades(undefined), []);
  assert.deepEqual(selectAuditLog(null), []);

  /* A future shape may nest the payload under .data. */
  const nested = { data: { factions: [{ id: "x" }], paper_trades: [], audit_log: [] } };
  assert.deepEqual(selectFactions(nested), [{ id: "x" }]);
  assert.deepEqual(selectPaperTrades(nested), []);
  assert.deepEqual(selectAuditLog(nested), []);

  /* Non-array values are not arrays — never returned as if they were. */
  assert.deepEqual(selectFactions({ factions: "nope" }), []);
});

test("consoleData.ts makes no other RPC or table read", () => {
  const source = readFileSync(
    new URL("../src/lib/consoleData.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /client\.rpc\("rise_console_snapshot"\)/);
  /* Every RPC call in the file — code and header comment alike — names
     rise_console_snapshot, and only that one. */
  assert.deepEqual(
    source.match(/\.rpc\("([^"]+)"\)/g) ?? [],
    ['.rpc("rise_console_snapshot")', '.rpc("rise_console_snapshot")'],
  );
  assert.equal(source.includes(".from("), false);
  /* No Supabase client import — the layer takes a minimal RPC client as a
     parameter instead. (The word "supabase" appears in the header prose,
     where the migration contract is documented, so the check is on imports.) */
  assert.equal(/import[^;]*supabase/i.test(source), false);
  /* The header states the migration contract: layer only, no tab migrated. */
  assert.match(source, /does not migrate any tab/);
  assert.match(source, /6 \/ 5 \/ 5/);
});
