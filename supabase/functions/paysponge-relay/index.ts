import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { createRelay } from './relay.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function getSecret(name: string): Promise<unknown> {
  const { data, error } = await db.from('internal_secrets').select('value')
    .eq('name', name).abortSignal(AbortSignal.timeout(4000)).maybeSingle();
  if (error) throw new Error('Wallet configuration unavailable');
  return data?.value ?? null;
}

Deno.serve(createRelay({
  authenticate: async token => {
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return 'signed-out';
    const operator = await db.from('app_operators').select('user_id')
      .eq('user_id', user.id).abortSignal(AbortSignal.timeout(4000)).maybeSingle();
    return operator.error || !operator.data ? 'forbidden' : 'operator';
  },
  configuration: async () => {
    const [url, token] = await Promise.all([getSecret('paysponge_mcp_url'), getSecret('paysponge_mcp_token')]);
    return { url, token };
  },
}));
