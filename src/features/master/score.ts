import type { JobEvent } from "./store";

export function scorePeriod(
  events: JobEvent[],
  start: number,
  end: number,
  complete: boolean,
) {
  const jobs = new Map<string, JobEvent>();
  let refunds = 0;
  const seenRefunds = new Set<string>();
  for (const e of events) {
    const time = Date.parse(e.at);
    if (time < start || time >= end) continue;
    const j = e.job;
    if (
      j.refundHash &&
      /^0x[0-9a-f]{64}$/i.test(j.refundHash) &&
      !seenRefunds.has(j.refundHash)
    ) {
      seenRefunds.add(j.refundHash);
      refunds++;
    }
    if (
      j.state === "settled" &&
      j.confirmedExternal === true &&
      j.verifierVerdict === "PASS" &&
      j.receiptSignature &&
      j.txHash &&
      /^0x[0-9a-f]{64}$/i.test(j.txHash)
    )
      jobs.set(j.id, e);
  }
  if (!complete)
    return {
      count: null,
      fee: null,
      avg: null,
      ev: null,
      concentration: null,
      refunds: null,
    };
  const rows = [...jobs.values()].map((e) => e.job);
  const sum = (field: "amountAtomic" | "feeAtomic" | "realizedCostAtomic") =>
    rows.every((j) => Number.isSafeInteger(j[field]) && j[field]! >= 0)
      ? rows.reduce((a, j) => a + j[field]!, 0)
      : null;
  const stake = sum("amountAtomic"),
    fees = sum("feeAtomic"),
    cost = sum("realizedCostAtomic");
  const wallets = new Map<string, number>();
  for (const j of rows)
    if (j.buyerWallet && j.amountAtomic != null) {
      const key = j.buyerWallet.toLowerCase();
      wallets.set(key, (wallets.get(key) ?? 0) + j.amountAtomic);
    }
  return {
    count: rows.length,
    fee: fees,
    avg: rows.length && stake != null ? stake / rows.length : null,
    ev:
      rows.length && fees != null && cost != null
        ? (fees - cost) / rows.length
        : null,
    concentration:
      stake && wallets.size && rows.every((j) => j.buyerWallet)
        ? (100 * Math.max(...wallets.values())) / stake
        : null,
    refunds,
  };
}
