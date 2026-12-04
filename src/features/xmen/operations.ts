import { hasDatabaseAccess, supabase } from '@/lib/supabase';
import { evaluatePower, noEvidence } from './evidence';
import type { PowerId, PowerResult } from './types';

export { powerLabels } from './types';

export async function runPowerSet(ids: readonly PowerId[]): Promise<PowerResult[]> {
  const unavailable = () => ids.map(id => noEvidence(id, 'Live operator scout evidence is unavailable.'));
  if (!hasDatabaseAccess) return unavailable();
  try {
    const session = await supabase.auth.getSession();
    const user = session.data.session?.user.id;
    if (session.error || !user) return unavailable();
    const { data, error } = await supabase.rpc('rise_omni_control', { run_now: false })
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) return unavailable();
    const current = await supabase.auth.getSession();
    if (current.error || current.data.session?.user.id !== user) return unavailable();
    const now = Date.now();
    return ids.map(id => evaluatePower(id, data, now));
  } catch {
    return unavailable();
  }
}

export async function runPower(id: PowerId): Promise<PowerResult> {
  const [result] = await runPowerSet([id]);
  return result;
}
