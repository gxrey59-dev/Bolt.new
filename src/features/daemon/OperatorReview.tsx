import { useEffect, useRef, useState } from 'react';
import { operatorFetch } from '../../lib/operatorAuth';
import type { DaemonComparison } from '../../../supabase/functions/_shared/daemonMandate';
import ReviewResult from './ReviewResult';

type GateStatus = {
  mode: 'HALTED' | 'REVIEW';
  version: number;
  heartbeatUntil: string | null;
  reason: string;
  executionEnabled: false;
};
type Receipt = {
  decision: string;
  policyDecision?: string;
  reasons: string[];
  metrics: { comparisons: DaemonComparison[] } | null;
  receipt: { seq: number; hash: string };
  executionEnabled: false;
};
type Action = 'halt' | 'heartbeat' | 'restart';
class AccessDenied extends Error {}

async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await operatorFetch('daemon-capital/' + path, body === undefined ? { signal, cache: 'no-store' } :
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body) });
  if (!response.ok) {
    const message = response.status === 409 ? 'The gate changed or this request conflicts with a previous decision. Refresh controls before continuing.'
      : response.status === 401 || response.status === 403 ? 'Verified operator access is required.'
      : response.status === 400 || response.status === 422 ? 'The service rejected these inputs. Check the request format, timestamp and origin.'
      : 'The gate service is unavailable. Check status before repeating a request.';
    if (response.status === 401 || response.status === 403) throw new AccessDenied(message);
    throw Error(message);
  }
  return response.json() as Promise<T>;
}

// A PM's stable proposal ID also recovers the same receipt after a reload.
// The database scopes request IDs by operator and rejects conflicting contents.
async function proposalRequestId(frame: object, source: string) {
  const id = 'requestId' in frame && typeof frame.requestId === 'string' && frame.requestId ? frame.requestId : source;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('rise.daemon.proposal.v1|' + id));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

function validStatus(data: GateStatus) {
  return data && (data.mode === 'HALTED' || data.mode === 'REVIEW') && Number.isSafeInteger(data.version) &&
    data.version >= 0 && data.executionEnabled === false && (data.heartbeatUntil === null ||
      (typeof data.heartbeatUntil === 'string' && Number.isFinite(Date.parse(data.heartbeatUntil))));
}

export default function OperatorReview() {
  const [status, setStatus] = useState<GateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [source, setSource] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const active = useRef<AbortController | null>(null);
  const lastRequest = useRef<{ body: string; id: string } | null>(null);
  const mounted = useRef(true);
  // Retry the same action under its original ID when delivery is ambiguous.
  function idFor(body: string) {
    if (lastRequest.current?.body !== body) lastRequest.current = { body, id: crypto.randomUUID() };
    return lastRequest.current.id;
  }
  async function perform(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const deadline = setTimeout(() => controller.abort(), 15_000);
    setBusy(true); setFault(''); setNote('');
    try { await work(controller.signal); }
    catch (e) {
      if (mounted.current && active.current === controller) {
        if (e instanceof AccessDenied) {
          setReceipt(null); setStatus(null); setSource(''); setChecked(false); setReason(''); setNote('');
          lastRequest.current = null;
        }
        setFault(controller.signal.aborted ? 'Request timed out. Refresh controls to check whether it was received.' :
          e instanceof Error ? e.message : 'The request could not be confirmed.');
      }
    } finally {
      clearTimeout(deadline);
      if (active.current === controller) { active.current = null; if (mounted.current) setBusy(false); }
    }
  }
  function refresh() {
    void perform(async signal => {
      setStatus(null);
      const data = await request<GateStatus>('status', signal);
      if (!validStatus(data)) throw Error('The returned control status is incomplete.');
      if (!signal.aborted) setStatus(data);
    });
  }
  useEffect(() => {
    mounted.current = true;
    refresh();
    return () => { mounted.current = false; active.current?.abort(); active.current = null; };
    // The control panel is remounted when the operator view or session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (status?.mode !== 'REVIEW' || !status.heartbeatUntil) return;
    const wake = () => setClock(Date.now());
    const timer = window.setTimeout(wake, Math.max(0, Date.parse(status.heartbeatUntil) - Date.now()) + 20);
    document.addEventListener('visibilitychange', wake);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [status]);
  const expired = status?.mode === 'REVIEW' && (!status.heartbeatUntil || Date.parse(status.heartbeatUntil) <= clock);

  function control(action: Action) {
    if (!status) return;
    const update = { action, expectedVersion: status.version,
      ...(action === 'heartbeat' ? {} : { reason: reason.trim() }),
      ...(action === 'restart' ? { reconciled: checked } : {}) };
    void perform(async signal => {
      const data = await request<GateStatus>('control', signal, { ...update, requestId: idFor(JSON.stringify(update)) });
      if (!validStatus(data)) throw Error('Control response is incomplete. Refresh controls before retrying.');
      if (signal.aborted) return;
      setStatus(data); setClock(Date.now()); setChecked(false); setReason('');
      lastRequest.current = null;
      setNote(action === 'restart' ? 'Review gate restarted.' : action === 'halt' ? 'Review gate halted.' : 'Heartbeat renewed.');
    });
  }
  function review() {
    if (!status) return;
    void perform(async signal => {
      setReceipt(null);
      let frame: unknown;
      try { frame = JSON.parse(source); } catch { throw Error('Enter a valid JSON document.'); }
      if (!frame || typeof frame !== 'object' || !('origin' in frame) || frame.origin !== 'OPERATOR_ATTESTED') {
        throw Error('A recorded review requires an OPERATOR_ATTESTED proposal frame.');
      }
      const requestId = await proposalRequestId(frame, source);
      const data = await request<Receipt>('proposals', signal, { requestId, frame });
      if (!data || !['ALLOW', 'VETO', 'UNWIND_ONLY'].includes(data.decision) || !Array.isArray(data.reasons) ||
          !data.reasons.every(s => typeof s === 'string') || !Number.isSafeInteger(data.receipt?.seq) ||
          !/^[a-f0-9]{64}$/.test(data.receipt.hash) || data.executionEnabled !== false) {
        throw Error('A decision receipt could not be verified. Retry the same proposal to recover it.');
      }
      if (signal.aborted) return;
      setReceipt(data);
      setStatus(null);
      const updated = await request<GateStatus>('status', signal);
      if (!validStatus(updated)) throw Error('Refresh controls to confirm the gate status following this review.');
      if (!signal.aborted) { setStatus(updated); setClock(Date.now()); }
    });
  }
  return <section className="dc-pane" aria-label="Operator mandate controls">
    <div className="dc-section-head"><div><h2>Operator review</h2><p>Record a private proposal, renew the watchdog or halt further risk reviews.</p></div>
      <button type="button" disabled={busy} onClick={refresh}>Refresh controls</button></div>
    {status && <div className="dc-control-status" data-halted={expired || status.mode === 'HALTED'}>
      <strong>{expired ? 'HEARTBEAT EXPIRED' : status.mode}</strong><span>Control version {status.version}</span>
      {status.heartbeatUntil && <span>Heartbeat deadline <time dateTime={status.heartbeatUntil}>{status.heartbeatUntil}</time></span>}
      {status.reason && <p>{status.reason}</p>}
    </div>}
    {expired && <p className="dc-muted">The heartbeat deadline passed. Refresh controls for the latched gate status.</p>}
    <div className="dc-op-grid"><div><h3>Control room</h3>
      <p>Restart requires a fresh reconciliation and an operator’s reason. A halt suspends review authority and leaves existing positions for reconciliation.</p>
      <label>Control reason<input maxLength={240} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <label className="dc-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
        <span>I have reconciled positions, cash and open orders.</span></label>
      <div className="dc-actions">
        <button type="button" disabled={busy || status?.mode !== 'REVIEW' || !!expired} onClick={() => control('heartbeat')}>Renew heartbeat</button>
        <button type="button" disabled={busy || !status || !reason.trim() || status.mode === 'HALTED'} onClick={() => control('halt')}>Halt reviews</button>
        <button type="button" disabled={busy || status?.mode !== 'HALTED' || !checked || !reason.trim()} onClick={() => control('restart')}>Restart reviews</button>
      </div></div>
      <div><h3>Submit for review</h3><p>Provide timestamped, operator-attested scenario evidence. The service records its decision and submits zero orders.</p>
        <label>Operator proposal JSON<textarea value={source} spellCheck={false} rows={5} maxLength={240_000} onChange={e => {
          setSource(e.target.value); setReceipt(null);
        }} /></label>
        <button type="button" className="dc-primary" disabled={busy || !status || !source.trim()} onClick={review}>Review and record proposal</button>
      </div></div>
    {busy && <p role="status">Waiting for the gate service…</p>}
    {fault && <p className="dc-error" role="alert">{fault}</p>}
    {note && <p role="status">{note}</p>}
    {receipt && <><ReviewResult key={receipt.receipt.hash} action={receipt.decision} reasons={receipt.reasons}
      label="Recorded decision" comparisons={receipt.metrics?.comparisons ?? []} />
      {receipt.policyDecision && receipt.policyDecision !== receipt.decision && <p className="dc-muted">Underlying policy result · {receipt.policyDecision}. The control state determined the recorded decision.</p>}
      <p className="dc-seal">Receipt #{receipt.receipt.seq} · <code>{receipt.receipt.hash}</code></p></>}
  </section>;
}
