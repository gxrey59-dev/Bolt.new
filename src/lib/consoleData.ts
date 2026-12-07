/* Console data — the single data-read layer for the cockpit tabs.
 *
 * One rule: every tab reads the console through readConsoleSnapshot, which
 * calls ONLY supabase.rpc("rise_console_snapshot"). It never invents data:
 * on any error it returns { ok: false, reason } and the caller shows the
 * unavailable state.
 *
 * MIGRATION NOTE — this file creates the layer, it does not migrate any tab.
 * factions / paper_trades / audit_log are currently read directly from
 * components in 6 / 5 / 5 places (supabase.from calls in engine.ts,
 * useLiveTrades.ts, revenueData.ts, TradingOracle.tsx, PaperTradingPanel.tsx,
 * LiveTradingDashboard.tsx, WithdrawalStatusBanner.tsx, WithdrawalErrorLog.tsx
 * and the operator dashboard-data fetch in WorkspacePanel.tsx). Those reads
 * must move to these selectors one tab at a time.
 *
 * SHAPE ASSUMPTION — the current rise_console_snapshot() SQL
 * (supabase/migrations/20261205000100_master_console.sql) returns only
 * ownerWallet, lanes, agents, alerts, recordedJobs and asOf. It does NOT
 * return factions, paper_trades or audit_log keys today, so the selectors
 * below return [] for those until the RPC is extended to include them. The
 * selectors are defensive anyway: they accept the snapshot itself, a
 * snapshot nested under .data, or null, and never throw. */

export type ConsoleSnapshot = Record<string, unknown>;

/** Minimal shape of the Supabase client this layer needs — just the RPC. */
export type SnapshotRpcClient = {
  rpc: (fn: string) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>;
};

export type ConsoleRead =
  | { ok: true; snapshot: ConsoleSnapshot }
  | { ok: false; reason: string };

/** The only console read. Never fake data, never another RPC or table read. */
export async function readConsoleSnapshot(
  client: SnapshotRpcClient,
): Promise<ConsoleRead> {
  try {
    const { data, error } = await client.rpc("rise_console_snapshot");
    if (error) {
      return { ok: false, reason: error.message ?? "rise_console_snapshot failed" };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, reason: "rise_console_snapshot returned no snapshot" };
    }
    return { ok: true, snapshot: data as ConsoleSnapshot };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "rise_console_snapshot threw",
    };
  }
}

function pickArray(
  snapshot: ConsoleSnapshot | null | undefined,
  key: string,
): unknown[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const direct = snapshot[key];
  if (Array.isArray(direct)) return direct;
  /* A future RPC shape may nest the payload under .data — accept that too. */
  const nested = snapshot.data;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const inner = (nested as Record<string, unknown>)[key];
    if (Array.isArray(inner)) return inner;
  }
  return [];
}

/** Factions in the snapshot, or [] when the snapshot has none. Never throws. */
export function selectFactions(
  snapshot: ConsoleSnapshot | null | undefined,
): unknown[] {
  return pickArray(snapshot, "factions");
}

/** Paper trades in the snapshot, or [] when the snapshot has none. Never throws. */
export function selectPaperTrades(
  snapshot: ConsoleSnapshot | null | undefined,
): unknown[] {
  return pickArray(snapshot, "paper_trades");
}

/** Audit log entries in the snapshot, or [] when the snapshot has none. Never throws. */
export function selectAuditLog(
  snapshot: ConsoleSnapshot | null | undefined,
): unknown[] {
  return pickArray(snapshot, "audit_log");
}
