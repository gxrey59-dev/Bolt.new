import { useCallback, useEffect, useRef, useState } from 'react';
import { operatorFetch } from '@/lib/operatorAuth';
import { supabase } from '@/lib/supabase';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

export type Run = {
  backend: string;
  energy: number;
  evaluations: number;
  latencyMs: number;
  targetMet: boolean | null;
  optimalityProven: boolean;
  quantum: boolean;
  constraints: { retained: number; required: number };
};
export type Role = {
  id: string;
  label: string;
  role: 'buyer' | 'seller' | 'verifier' | 'scout' | 'settlement';
  paused: boolean;
  maxQueue: number;
  maxQuoteMinor?: number;
};
export type Job = {
  id: string;
  state: 'proposed' | 'queued' | 'leased' | 'delivered' | 'verified' | 'failed' | 'disputed';
  buyerId: string;
  sellerId: string;
  verifierId: string | null;
  priceMinor: number;
  asset: string;
  deadline: string;
  termsHash: string;
  retained: number | null;
  required: number | null;
  createdAt: string;
  attempts?: number;
};
export type RadioAlert = {
  id: number;
  jobId: string | null;
  kind: string;
  message: string;
  createdAt: string;
  acknowledgedAt: string | null;
};
type RadioMessage = { id: number | string; jobId: string; speaker: string; kind: string; payload: Record<string, unknown>; hash: string; previousHash: string | null; createdAt: string };
type MerchantReceipt = {
  created_at: string; settled_at: string | null; transaction_hash: string | null; amount_minor: number;
  origin?: 'internal_proof' | 'unclassified';
};
export type Status = {
  stopped: boolean;
  wallet: string | null;
  paidPackUnits: number;
  creditsAvailable: number;
  revokedPacks: number;
  pack: { amount: number; units: number } | null;
  largePack?: { amount: number; units: number } | null;
  routerRuns: { id: number; at: string; result: Run }[];
  merchant: MerchantReceipt[];
  operations?: {
    alerts: RadioAlert[];
    jobs: Job[];
    roles: Role[];
    messages?: RadioMessage[];
    stats: { verified: number; failed: number; disputed: number; constraintsRetained: number; constraintsRequired: number };
  } | null;
  ledger?: {
    baseConfirmedMinor: number; baseInternalProofMinor?: number; baseUnclassifiedMinor?: number;
    merchantReceipts?: MerchantReceipt[]; stripePackGrossCents: number; refundedOrHeldPacks: number; latestRunAt?: string | null;
  } | null;
};

export async function pitRequest<T>(mutation?: Record<string, unknown>): Promise<T> {
  const result = await operatorFetch('nitrous', mutation
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mutation) }
    : { cache: 'no-store' });
  const payload = await result.json().catch(() => null);
  if (!result.ok || !payload) throw new Error(payload?.error ?? 'Pit Lane service unavailable.');
  return payload as T;
}

/** All cockpit zones consume one snapshot. Realtime events carry no private fields and only invalidate it. */
export function usePitStore() {
  const [status, setStatus] = useState<Status | null>(null);
  const [stale, setStale] = useState(false);
  const [observedAt, setObservedAt] = useState<number | null>(null);
  const [realtime, setRealtime] = useState(false);
  const pending = useRef<Promise<void> | null>(null);
  const forced = useRef(false);
  const refresh = useCallback((afterMutation = false) => {
    if (afterMutation) forced.current = true;
    if (pending.current) return pending.current;
    pending.current = (async () => {
      do {
        forced.current = false;
        try {
          const next = await pitRequest<Status>();
          if (typeof next.stopped !== 'boolean' || !Array.isArray(next.routerRuns) || !Array.isArray(next.merchant) ||
            !Number.isFinite(next.creditsAvailable)) throw new Error('Malformed cockpit snapshot.');
          setStatus(next);
          setObservedAt(Date.now());
          setStale(false);
        } catch {
          setStale(true);
        }
      } while (forced.current);
    })().finally(() => { pending.current = null; });
    return pending.current;
  }, []);

  useVisibilityPolling(refresh, realtime ? 30_000 : 8_000);
  useEffect(() => {
    let dropped = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const pulse = supabase.channel('pit-control-v1')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pit_change_pulse' }, () => {
        if (dropped || document.visibilityState !== 'visible') return;
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void refresh(true), 120);
      })
      .subscribe(state => { if (!dropped) setRealtime(state === 'SUBSCRIBED'); });
    return () => {
      dropped = true;
      if (debounce) clearTimeout(debounce);
      void supabase.removeChannel(pulse);
    };
  }, [refresh]);
  return { status, stale, realtime, observedAt, refresh };
}
