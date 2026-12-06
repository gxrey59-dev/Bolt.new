import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
Deno.serve(async (req: Request) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Cache-Control': 'no-store',
  };
  const reply = (body: object, status = 200) => Response.json(body, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'GET') return reply({ message: 'Method not allowed.' }, 405);
  const bearer = req.headers.get('Authorization');
  if (!bearer?.startsWith('Bearer ')) return reply({ message: 'Operator sign-in required.' }, 401);
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user }, error } = await db.auth.getUser(bearer.slice(7));
    if (error || !user) return reply({ message: 'Operator sign-in required.' }, 401);
    const operator = await db.from('app_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operator.error || !operator.data) return reply({ message: 'Operator access required.' }, 403);
    const catalog = await db.from('nft_collection')
      .select('id, rarity, total_supply, minted_count').order('id').limit(250);
    if (catalog.error) return reply({ message: 'Archive unavailable.' }, 503);
    return reply({ catalog: catalog.data.map((item, n) => ({
      id: item.id, label: 'Archived edition ' + String(n + 1).padStart(2, '0'),
      rarity: item.rarity, supply: item.total_supply, recordedUnits: item.minted_count,
    })) });
  } catch {
    return reply({ message: 'Archive unavailable.' }, 503);
  }
});
