import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import Stripe from 'npm:stripe@23.0.0';
import { parseJob, solve } from './router.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const sk = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const priceId = Deno.env.get('STRIPE_CREDIT_PACK_PRICE_ID') ?? '';
const stripe = /^(sk|rk)_live_/.test(sk) && /^price_[A-Za-z0-9]+$/.test(priceId) ? new Stripe(sk, { apiVersion: '2026-09-30.endive' }) : null;
const home = 'https://wu-tang-financial-we-ktxe.bolt.host/#pit-lane';
const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Cache-Control': 'no-store',
};
const reply = (data: unknown, status=200) => Response.json(data,{status,headers});
async function run(a: string, x: Record<string, unknown>) {
  const { data, error } = await db.rpc('rise_pit_service', { a, x });
  if (error) throw Error(error.message);
  return data;
}
async function offer() {
  if (!stripe) return null;
  const price = await stripe.prices.retrieve(priceId);
  if (!price.active || price.type !== 'one_time' || price.currency !== 'usd' || !price.unit_amount ||
      price.unit_amount > 10000 || !price.livemode) return null;
  return { id: price.id, amount: price.unit_amount, units: 100, live: price.livemode };
}
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null,{headers});
  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reply({error:'Operator sign-in required'},401);
  try {
    const {data:{user},error} = await db.auth.getUser(token);
    if (error || !user) return reply({error:'Operator sign-in required'},401);
    const operator = await db.from('app_operators').select('user_id').eq('user_id',user.id).maybeSingle();
    if (operator.error || !operator.data) return reply({error:'Operator access required'},403);
    if (req.method === 'GET') {
      const [snapshot, pack] = await Promise.all([run('snapshot',{user:user.id}),offer().catch(() => null)]);
      return reply({...snapshot,pack,overageEnabled:false,autoTopupEnabled:false});
    }
    if (req.method !== 'POST') return reply({error:'Method not allowed'},405);
    const text = await req.text();
    if (text.length > 16384) return reply({error:'Request too large'},413);
    let body;
    try { body = JSON.parse(text); } catch { return reply({error:'Invalid JSON'},400); }
    if (body?.action === 'stop' || body?.action === 'resume') {
      await run(body.action,{user:user.id});
      return reply({ok:true});
    }
    if (body?.action === 'route') {
      let job;
      try { job = parseJob(body.job); } catch (e) { return reply({error: (e as Error).message},400); }
      // Refuse new work while paused. Persistence rechecks this gate under lock.
      const state = await run('snapshot',{user:user.id});
      if (state.stopped) return reply({error:'Router paused'},423);
      if (state.creditsAvailable < 1) return reply({error:'No router credits remain'},402);
      const result = solve(job);
      await run('log_run',{user:user.id,result});
      return reply(result);
    }
    if (body?.action === 'pack') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.key ?? '')) return reply({error:'Checkout request ID required'},400);
      const pack = await offer();
      if (!pack || !stripe) return reply({error:'Stripe credit packs are not configured'},503);
      const x = {user:user.id,key:body.key,price:pack.id,amount:pack.amount,units:pack.units};
      const reserved = await run('reserve_pack',x);
      if (reserved.state !== 'pending' || reserved.price_id !== pack.id || reserved.amount !== pack.amount) return reply({error:'Checkout is closed or changed'},409);
      if (reserved.session_id) {
        const existing = await stripe.checkout.sessions.retrieve(reserved.session_id);
        if (existing.status !== 'open' || !existing.url) return reply({error:'Checkout is no longer open'},409);
        return reply({url:existing.url});
      }
      if (Date.now() - Date.parse(reserved.created_at) > 23 * 3_600_000) return reply({error:'Checkout reservation expired'},409);
      const metadata = { rise_pit_pack: 'v1', rise_pit_user: user.id, rise_pit_key: body.key };
      const checkout = await stripe.checkout.sessions.create({
        mode:'payment', line_items:[{price:pack.id,quantity:1}], success_url:home, cancel_url:home,
        metadata, payment_intent_data:{metadata},
      },{idempotencyKey:`rise-pit-v1-${user.id}-${body.key}`});
      await run('bind_pack',{...x,session:checkout.id});
      return reply({url:checkout.url});
    }
    return reply({error:'Unknown action'},400);
  } catch (e) {
    const msg=(e as Error).message;
    if (msg==='Router paused') return reply({error:msg},423);
    if (msg==='Router rate limit') return reply({error:msg},429);
    if (msg==='Router credits exhausted') return reply({error:msg},402);
    return reply({error:'Pit lane service unavailable'},503);
  }
});
