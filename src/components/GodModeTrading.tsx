import { useState, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

type Control = {
  enabled: boolean; revision: number; live: boolean; halted: boolean; scheduled: boolean;
  maxPositionPct: number; maxDailyLossPct: number;
};

async function request(action: 'status' | 'start' | 'stop', revision?: number): Promise<Control> {
  const { data, error } = await supabase.rpc('rise_god_mode', { p_action: action, p_revision: revision ?? null })
    .abortSignal(AbortSignal.timeout(10000));
  if (error) throw new Error(error.message);
  if (!data || !['enabled','live','halted','scheduled'].every(key => typeof data[key] === 'boolean')
    || !Number.isSafeInteger(data.revision) || data.revision < 0) throw new Error('Trading controls unavailable.');
  return data;
}

export default function GodModeTrading() {
  const [control, setControl] = useState<Control | null>(null);
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    if (writing.current) return;
    const generation = ++version.current;
    try {
      const latest = await request('status');
      if (version.current === generation) setControl(latest);
    } catch { if (version.current === generation) { setControl(null); setConfirm(null); } }
  }, []);
  useVisibilityPolling(refresh, 10000);
  const limits = control && [control.maxPositionPct,control.maxDailyLossPct].every(v => Number.isFinite(v) && v > 0 && v <= 100);
  const ready = control?.live && !control.halted && control.scheduled && limits;
  async function change(action: 'start' | 'stop') {
    if (!control || writing.current || (action === 'start' && (!ready || confirm !== control.revision))) return;
    writing.current = true; version.current++; setBusy(true); setNotice(''); setConfirm(null);
    try {
      const verified = await request(action, control.revision);
      if (verified.enabled !== (action === 'start')) throw new Error('Unexpected entry permission.');
      setControl(verified);
      setNotice(verified.enabled ? 'New entries enabled for qualifying signals.' : 'New entries stopped. Existing orders and position exits can finish.');
    } catch (error) {
      setNotice('Request could not be confirmed. ' + (error instanceof Error ? error.message : 'Check current status.'));
    } finally { writing.current = false; await refresh(); setBusy(false); }
  }
  const button = 'min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-40';
  return <section aria-label="God Mode Trading" className="space-y-3 rounded-xl border border-emerald-500/40 bg-zinc-950 p-5 text-sm text-zinc-200">
    <h3 className="text-lg font-bold text-white">God Mode Trading</h3>
    <p>Continuous Binance.US spot entries · the strategy scanner runs every 30 seconds.</p>
    <p role="status">{!control ? 'Entry permission unavailable' : !control.live ? 'Paper mode' : control.halted ? 'Kill switch active' : !control.scheduled ? 'Scanner paused' : control.enabled ? 'New entries enabled' : 'New entries stopped'}</p>
    {limits && control && <p>Position limit {control.maxPositionPct}% · daily loss limit {control.maxDailyLossPct}%</p>}
    <div className="flex flex-wrap gap-2">
      {confirm !== null && control?.revision === confirm && ready ? <>
        <button type="button" disabled={busy} className={button+' border-emerald-400'} onClick={() => void change('start')}>Confirm continuous live trading</button>
        <button type="button" className={button} onClick={() => setConfirm(null)}>Cancel</button>
      </> : <button type="button" disabled={busy || !ready || control?.enabled} className={button+' border-emerald-400'} onClick={() => control && setConfirm(control.revision)}>Start trades</button>}
      <button type="button" disabled={busy || !control?.enabled} className={button+' border-red-400'} onClick={() => void change('stop')}>Stop new entries</button>
      {!control && <button type="button" className={button} onClick={() => void refresh()}>Refresh status</button>}
    </div>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
