export interface PublicReceipt {
  seq: number;
  kind: string;
  decision: string;
  recordedAt: string;
  previousHash: string;
  hash: string;
  commitment: string;
}

export interface AuditPage {
  delaySeconds: number;
  receipts: PublicReceipt[];
  nextAfter: number | null;
}

export async function verifyPublicPage(rows: PublicReceipt[], previous?: PublicReceipt): Promise<void> {
  let seq = previous?.seq ?? 0;
  let hash = previous?.hash ?? '0'.repeat(64);
  const hex = /^[a-f0-9]{64}$/;
  for (const row of rows) {
    if (!row || row.seq !== seq + 1 || row.previousHash !== hash || !hex.test(row.hash) || !hex.test(row.commitment) ||
        typeof row.kind !== 'string' || typeof row.decision !== 'string' ||
        typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt))) {
      throw Error('Receipt order or hash fields failed verification.');
    }
    const encoded = ['daemon.log.v1', row.seq, row.recordedAt, row.kind, row.decision, row.commitment, row.previousHash].join('|');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(encoded));
    const computed = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    if (computed !== row.hash) throw Error('The public receipt digest could not be reproduced.');
    seq = row.seq;
    hash = row.hash;
  }
}
