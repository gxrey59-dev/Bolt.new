import { createClient } from "npm:@supabase/supabase-js@2.45.4";
Deno.serve(async(req:Request)=>{
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET, OPTIONS"};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
if(req.method==="OPTIONS")return new Response(null,{headers});
if(req.method!=="GET")return reply({error:"Read only; payouts disabled"},405);
try{
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const token=req.headers.get("Authorization")?.replace(/^Bearer\s+/i,"")??"";
const {data:{user},error}=await db.auth.getUser(token);
if(error||!user)return reply({error:"Unauthorized"},401);
const op=await db.from("app_operators").select("user_id").eq("user_id",user.id).maybeSingle();
if(op.error||!op.data)return reply({error:"Forbidden"},403);
const key=Deno.env.get("STRIPE_SECRET_KEY")??"";
if(!key.startsWith("sk_live_")&&!key.startsWith("rk_live_"))return reply({error:"Live Stripe reconciliation unavailable",withdrawable:null,payoutEnabled:false},503);
const orders=await db.from("stripe_orders").select("payment_intent_id,amount_total,currency").eq("payment_status","paid").is("deleted_at",null).limit(100);
if(orders.error)throw Error("Orders unavailable");
const seen=new Set<string>();const receipts=[];
for(const order of orders.data??[]){
const id=order.payment_intent_id;
if(typeof id!=="string"||!/^pi_[A-Za-z0-9]+$/.test(id)||seen.has(id))continue;
seen.add(id);
const r=await fetch("https://api.stripe.com/v1/payment_intents/"+id+"?expand%5B%5D=latest_charge.balance_transaction",{headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(5000)});
if(!r.ok)throw Error("Provider reconciliation incomplete");
const p=await r.json(),ch=p.latest_charge,b=ch?.balance_transaction;
if(p.livemode!==true||p.status!=="succeeded"||ch?.paid!==true||ch?.disputed!==false||ch?.amount_refunded!==0||b?.status!=="available"||p.currency!==order.currency||p.amount_received!==Number(order.amount_total)||!Number.isSafeInteger(b.net)||b.net<0)continue;
receipts.push({paymentIntent:id,currency:b.currency,netMinor:b.net,status:"settled_receipt_not_current_balance"});
}
if(receipts.length){
const saved=await db.from("omni_earned_receipts").upsert(receipts.filter(x=>x.currency==="usd"||x.currency==="usdc").map(x=>({provider:"stripe",receipt_id:x.paymentIntent,currency:x.currency,net_minor:x.netMinor,state:"settled",verified_at:new Date().toISOString()})),{onConflict:"provider,receipt_id"});
if(saved.error)throw Error("Ledger persistence failed");
}
return reply({receipts,scope:"up to 100 paid order rows; excludes subscriptions; historical receipts are not current available funds",withdrawable:null,payoutEnabled:false,binanceExcluded:true});
}catch{return reply({error:"Reconciliation unavailable",withdrawable:null,payoutEnabled:false},503)}
});