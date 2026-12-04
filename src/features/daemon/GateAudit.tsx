import { useEffect, useRef, useState } from 'react';
import { verifyPublicPage, type AuditPage, type PublicReceipt } from './receiptChain';

export default function GateAudit() {
  const [rows, setRows] = useState<PublicReceipt[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);

  async function read(after: number, prior: PublicReceipt[]) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const deadline = setTimeout(() => controller.abort(), 12_000);
    setBusy(true); setError('');
    try {
      const res = await fetch(import.meta.env.VITE_SUPABASE_URL + '/functions/v1/daemon-capital/audit?after=' + after, {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
      });
      if (!res.ok) throw Error('Public audit is unavailable.');
      const page = await res.json() as AuditPage;
      if (!Array.isArray(page.receipts) || page.receipts.length > 100 ||
          !Number.isInteger(page.delaySeconds) || page.delaySeconds <= 0 || !(page.nextAfter === null ||
            (Number.isSafeInteger(page.nextAfter) && page.nextAfter > after &&
              page.receipts[page.receipts.length - 1]?.seq === page.nextAfter))) throw Error('Unexpected audit response.');
      await verifyPublicPage(page.receipts, prior[prior.length - 1]);
      if (active.current !== controller || controller.signal.aborted) return;
      setRows([...prior, ...page.receipts]); setCursor(page.nextAfter);
      setDelay(page.delaySeconds); setCheckedAt(new Date().toISOString());
    } catch (e) {
      if (active.current === controller) setError(controller.signal.aborted ? 'The public audit request timed out.' :
        e instanceof Error ? e.message : 'Public audit is unavailable.');
    } finally {
      clearTimeout(deadline);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }
  useEffect(() => {
    void read(0, []);
    return () => { active.current?.abort(); active.current = null; };
  }, []);

  return <section className="dc-pane" aria-label="Public decision audit">
    <div className="dc-section-head"><div><h2>Public audit</h2>
      <p>Each public receipt commits to a private review. Identifiers, positions and trade instructions stay private.</p></div>
      <button type="button" onClick={() => void read(0, [])} disabled={busy}>Refresh public audit</button></div>
    {busy && <p role="status">Reading and checking published receipts…</p>}
    {error && <p role="alert" className="dc-error">{error}{checkedAt && ' Showing the last verified read.'}</p>}
    {checkedAt && <>
      <dl className="dc-audit-summary">
        <div><dt>Receipts checked</dt><dd>{rows.length}</dd></div>
        <div><dt>Publication delay</dt><dd>{(delay! / 3600).toLocaleString()} hours</dd></div>
        <div><dt>Last checked</dt><dd><time dateTime={checkedAt}>{new Date(checkedAt).toLocaleTimeString()}</time></dd></div>
      </dl>
      {rows.length === 0 ? <p className="dc-muted">No receipts are available after the publication delay.</p> :
        <><p className="dc-muted">Verified consecutive SHA-256 links from the first public receipt. The digest covers each published record and its sealed commitment.</p>
          <ol className="dc-receipts">{rows.map(r => <li key={r.seq}><details>
            <summary>#{r.seq} · {r.decision} · {r.kind}</summary>
            <p>{r.recordedAt}</p><p>Receipt <code>{r.hash}</code></p><p>Previous <code>{r.previousHash}</code></p>
            <p>Private commitment <code>{r.commitment}</code></p>
          </details></li>)}</ol></>}
      {cursor !== null && <button type="button" onClick={() => void read(cursor, rows)} disabled={busy}>Load next receipts</button>}
    </>}
  </section>;
}
