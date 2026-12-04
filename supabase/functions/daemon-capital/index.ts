import { evaluateDaemonMandate } from '../_shared/daemonMandate.ts';
import { daemonHandler } from './handler.ts';

const base = Deno.env.get('SUPABASE_URL')!;
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
async function call(name: string, args: Record<string, unknown>, key: string, authorization: string) {
  return await fetch(base + '/rest/v1/rpc/' + name, {
    method: 'POST', headers: { apikey: key, authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    signal: AbortSignal.timeout(6000), redirect: 'error',
  });
}
Deno.serve(daemonHandler(async authorization => {
  const result = await call('rise_daemon_operator', {}, anon, authorization);
  if (result.status === 401 || result.status === 403) return null;
  if (!result.ok) throw Error('Operator lookup unavailable');
  const id: unknown = await result.json();
  return typeof id === 'string' ? id : null;
}, async (name, args) => {
  const result = await call(name, args, service, 'Bearer ' + service);
  if (!result.ok) throw Error('Governance readback unavailable');
  return await result.json() as unknown;
}, evaluateDaemonMandate));
