import { createClient } from "npm:@supabase/supabase-js@2.45.4";
Deno.serve(async(req:Request)=>{
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET, OPTIONS","Cache-Control":"no-store"};
const reply=(x:unknown,status=200)=>Response.json(x,{status,headers});
if(req.method==="OPTIONS")return new Response(null,{headers});
if(req.method!=="GET")return reply({error:"Read only"},405);
try{
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const {data:{user},error}=await db.auth.getUser(req.headers.get("Authorization")?.replace(/^Bearer\s+/i,"")??"");
if(error||!user)return reply({error:"Unauthorized"},401);
const op=await db.from("app_operators").select("user_id").eq("user_id",user.id).maybeSingle();
if(op.error||!op.data)return reply({error:"Forbidden"},403);
const key=Deno.env.get("SUPERTEAM_API_KEY");
const action=new URL(req.url).searchParams.get("action")??"scan";
if(!["scan","status"].includes(action))return reply({error:"Invalid action"},400);
if(action==="status"&&!key)return reply({configured:false,registered:"unverified",submissionEnabled:false});
let keyValid: boolean | null = key ? null : false;
let r: Response | null = null;
if (key) {
  const agentPath = action==="status"?"/api/agents/status":"/api/agents/listings/live?take=20";
  r = await fetch("https://superteam.fun"+agentPath,{headers:{Authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(10000)});
  if (r.ok) keyValid = true;
  else if (r.status === 401 || r.status === 403) {
    // Dead or insufficient key: fall back to the public feed instead of
    // failing the scout. The UI surfaces keyValid so the key state is
    // visible rather than silently broken.
    keyValid = false;
    r = null;
  } else {
    return reply({error:"Provider unavailable",upstreamStatus:r.status},502);
  }
}
if (!r) {
  const path = action==="status"?"/api/listings?take=1":"/api/listings?take=50";
  r = await fetch("https://superteam.fun"+path,{headers:{},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!r.ok)return reply({error:"Provider unavailable",upstreamStatus:r.status},502);
}
const data: unknown=await r.json();
if(action==="status")return reply({configured:true,keyValid,providerResponded:true,submissionEnabled:false});
const nested=data && typeof data==="object" && "listings" in data ? data.listings : null;
const rows: unknown[] | null=Array.isArray(data)?data:Array.isArray(nested)?nested:null;
if(!rows)return reply({error:"Unknown provider response"},502);
const now=Date.now();
type Listing = { slug: string; title: string; deadline: string; token?: string; rewardAmount?: number; agentAccess: string; status: string; isWinnersAnnounced: boolean };
const listings=(rows as unknown[]).filter((entry): entry is Listing => {
 if (typeof entry !== 'object' || entry === null) return false;
 const x = entry as Partial<Listing>;
 return typeof x.slug === 'string' && typeof x.title === 'string' && typeof x.deadline === 'string'
   && ['AGENT_ALLOWED','AGENT_ONLY'].includes(x.agentAccess ?? '') && x.status === 'OPEN'
   && Date.parse(x.deadline) > now && x.isWinnersAnnounced === false;
}).map(x=>({slug:x.slug,title:x.title,deadline:x.deadline,token:x.token,rewardAmount:x.rewardAmount,requiresManualTermsReview:true}));
return reply({listings,source:keyValid===true?"agent":"public",keyValid,submissionEnabled:false,earningsVerified:false});
}catch{return reply({error:"Adapter unavailable"},503)}
});
