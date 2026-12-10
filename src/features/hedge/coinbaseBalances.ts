const decimalAmount = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

/** Coinbase balances arrive as exact decimal strings; the portfolio model works in bounded numbers. */
export function coinbaseBalancesAsHedge(raw: unknown): unknown[] | null {
  const payload = raw as { exchanges?: unknown; balances?: unknown } | null;
  const coinbase = Array.isArray(payload?.exchanges) ? payload.exchanges.find(row => (row as { exchange?: unknown })?.exchange === 'coinbase') as { status?: unknown } | undefined : undefined;
  if (coinbase?.status !== 'ready' || !Array.isArray(payload?.balances)) return null;
  const rows: unknown[] = [];
  for (const row of payload.balances as Record<string, unknown>[]) {
    if (row?.exchange !== 'coinbase' || typeof row.free !== 'string' || typeof row.locked !== 'string' ||
      !decimalAmount.test(row.free) || !decimalAmount.test(row.locked)) return null;
    rows.push({ asset: row.asset, free: Number(row.free), locked: Number(row.locked) });
  }
  return rows;
}
