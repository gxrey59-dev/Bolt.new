import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import Stripe from 'npm:stripe@23.0.0';
import { parseJob, solve } from './router.ts';
import { parseRadioAction } from './radio.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const sk = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const stripe = /^(sk|rk)_live_/.test(sk) ? new Stripe(sk, { apiVersion: '2026-09-30.endive' }) : null;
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
async function rpc(name: string, params: Record<string,unknown>) {
  const {data,error} = await db.rpc(name,params);
  if (error) throw Error(error.message);
  return data;
}
const requestKey = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function digestJob(job: unknown) {
  const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(job)));
  return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('');
}
async function offer(units: 100 | 500 = 100) {
  if (!stripe) return null;
  const large = units === 500;
  const product = large ? await stripe.products.retrieve('rise_pit_500_router_calls_v1') : null;
  if (product && (!product.active || product.metadata.units !== '500')) return null;
  const priceId=product ? product.default_price : await rpc('rise_pit_pack_price',{});
  if (typeof priceId!=='string'||!/^price_[A-Za-z0-9]+$/.test(priceId)) return null;
  const price=await stripe.prices.retrieve(priceId,{expand:['product']});
  if (!price.active || price.type!=='one_time' || price.currency!=='usd' || price.unit_amount!==(large ? 2000 : 500) ||
      price.tax_behavior!=='exclusive' || !price.livemode || typeof price.product==='string' ||
      price.product.deleted || !price.product.active || (large && price.product.id !== product?.id) || price.product.tax_code!=='txcd_10103000') return null;
  return { id: price.id, amount: price.unit_amount, units, live: price.livemode };
}
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null,{headers});
  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reply({error:'Operator sign-in required'},401);
  try {
    const {data:{user},error} = await db.auth.getUser(token);
    if (error || !user) return reply({error:'Operator sign-in required'},401);
    let body;
    if (req.method === 'POST') {
      const reader=req.body?.getReader();
      if (!reader) return reply({error:'Missing request'},400);
      const decoder=new TextDecoder(); let text='', bytes=0;
      while(true) {
        const part=await reader.read(); if(part.done) break;
        bytes+=part.value.byteLength;
        if(bytes>65536) { void reader.cancel(); return reply({error:'Request too large'},413); }
        text+=decoder.decode(part.value,{stream:true});
      }
      reader.releaseLock(); text+=decoder.decode();
      try { body = JSON.parse(text); } catch { return reply({error:'Invalid JSON'},400); }
      if (body?.action === 'radio') {
        const command=parseRadioAction(body);
        if (!command) return reply({error:'Invalid radio request'},400);
        const result=await rpc('rise_pit_operations',{...command,actor:user.id});
        const status=Number(result?.status);
        return reply(result,Number.isInteger(status)&&status>=400&&status<500?status:200);
      }
      if (bytes>16384) return reply({error:'Request too large'},413);
    }
    const operator = await db.from('app_operators').select('user_id').eq('user_id',user.id).maybeSingle();
    if (operator.error || !operator.data) return reply({error:'Operator access required'},403);
    if (req.method === 'GET') {
      const [snapshot, pack, largePack, operations, ledger] = await Promise.all([
        run('snapshot',{user:user.id}),
        offer().catch(() => null),
        offer(500).catch(() => null),
        rpc('rise_pit_operations',{a:'snapshot',actor:user.id,x:{}}).catch(() => null),
        rpc('rise_pit_journal_summary',{actor:user.id}).catch(() => null)
      ]);
      return reply({...snapshot,pack,largePack,operations:operations?.status>=400?null:operations,ledger,overageEnabled:false,autoTopupEnabled:false});
    }
    if (req.method !== 'POST') return reply({error:'Method not allowed'},405);
    if (body?.action === 'stop' || body?.action === 'resume') {
      await run(body.action,{user:user.id});
      return reply({ok:true});
    }
    if (body?.action === 'route') {
      let job;
      try { job = parseJob(body.job); } catch (e) { return reply({error: (e as Error).message},400); }
      if (!requestKey.test(body.key ?? '')) return reply({error:'Job idempotency key required'},400);
      const params={actor:user.id,key:body.key,digest:await digestJob(job)};
      const prior=await rpc('rise_pit_route_once',params);
      if (prior) return reply(prior);
      return reply(await rpc('rise_pit_route_once',{...params,solved:solve(job)}));
    }
    if (body?.action === 'pack') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.key ?? '')) return reply({error:'Checkout request ID required'},400);
      const units = body.units === undefined ? 100 : body.units;
      if (units !== 100 && units !== 500) return reply({error:'Unknown credit pack'},400);
      const pack = await offer(units);
      if (!pack || !stripe) return reply({error:'Stripe credit packs are not configured'},503);
      const x = {user:user.id,key:body.key,price:pack.id,amount:pack.amount,units:pack.units};
      const reserved = await run('reserve_pack',x);
      if (reserved.state !== 'pending' || reserved.price_id !== pack.id || reserved.amount !== pack.amount || reserved.units !== pack.units) return reply({error:'Checkout is closed or changed'},409);
      if (reserved.session_id) {
        const existing = await stripe.checkout.sessions.retrieve(reserved.session_id);
        if (existing.status !== 'open' || !existing.url) return reply({error:'Checkout is no longer open'},409);
        return reply({url:existing.url});
      }
      if (Date.now() - Date.parse(reserved.created_at) > 23 * 3_600_000) return reply({error:'Checkout reservation expired'},409);
      const metadata = { rise_pit_pack: 'v2-tax', rise_pit_user: user.id, rise_pit_key: body.key };
      const checkout = await stripe.checkout.sessions.create({
        mode:'payment', line_items:[{price:pack.id,quantity:1}], success_url:home, cancel_url:home,
        automatic_tax:{enabled:true},billing_address_collection:'required',customer_creation:'always',
        metadata, payment_intent_data:{metadata},
      },{idempotencyKey:`rise-pit-v1-${user.id}-${body.key}`});
      await run('bind_pack',{...x,session:checkout.id});
      return reply({url:checkout.url});
    }
    return reply({error:'Unknown action'},400);
  } catch (e) {
    const msg=(e as Error).message;
    if (msg==='Router idempotency key already belongs to another job') return reply({error:msg},409);
    if (msg==='Router paused') return reply({error:msg},423);
    if (msg==='Router rate limit') return reply({error:msg},429);
    if (msg==='Router credits exhausted') return reply({error:msg},402);
    return reply({error:'Pit lane service unavailable'},503);
  }
});
