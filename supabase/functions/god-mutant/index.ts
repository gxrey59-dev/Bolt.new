import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { runScout } from "../../../scripts/rise-soldiers.mjs";
import { forecast } from "../../../scripts/god-mutant-runtime.mjs";
import { runTick, type RunScout, type Store } from "./core.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function timingSafeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left), b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function cronAllowed(req: Request): Promise<boolean> {
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!provided) return false;
  const { data, error } = await supabase.from("internal_secrets").select("value").eq("name", "god_mutant_cron").maybeSingle();
  if (error) throw new Error(`Secret check failed: ${error.message}`);
  return !!data && timingSafeEqual(provided, data.value);
}

async function operatorAllowed(req: Request): Promise<boolean | "forbidden"> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return false;
  const { data: user } = await supabase.auth.getUser(token);
  if (!user.user) return false;
  const { data, error } = await supabase.from("app_operators").select("user_id").eq("user_id", user.user.id).maybeSingle();
  if (error) throw new Error(`Operator check failed: ${error.message}`);
  return data ? true : "forbidden";
}

const store: Store = {
  async claim(id, kind) {
    const { data, error } = await supabase.rpc("god_mutant_claim", { p_id: id, p_kind: kind, p_lease_seconds: 300 });
    if (error) throw new Error(`Claim failed: ${error.message}`);
    const row = Array.isArray(data) ? data[0] : null;
    return row ? { attempts: row.attempts } : null;
  },
  async finish(input) {
    const { data, error } = await supabase.rpc("god_mutant_finish", {
      p_id: input.id, p_attempt: input.attempt, p_ok: input.ok, p_result: input.result,
      p_error: input.error, p_observed_at: input.observedAt, p_lead_count: input.leadCount,
    });
    if (error) throw new Error(`Finish failed: ${error.message}`);
    return data === true;
  },
  checkpoint: {
    async read() {
      const { data, error } = await supabase.from("god_mutant_scout_checkpoint").select("record").eq("id", 1).maybeSingle();
      if (error) throw new Error(error.message);
      return data?.record ?? null;
    },
    async write(record) {
      const { error } = await supabase.from("god_mutant_scout_checkpoint")
        .upsert({ id: 1, record, updated_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
    },
  },
};

async function status() {
  const [jobs, history] = await Promise.all([
    supabase.from("god_mutant_jobs").select("id,status,attempts,lease_until,error,updated_at,result").order("created_at", { ascending: false }).limit(24),
    supabase.from("god_mutant_history").select("observed_at,lead_count").order("observed_at", { ascending: true }).limit(168),
  ]);
  if (jobs.error || history.error) throw new Error((jobs.error ?? history.error)!.message);
  const counts = (history.data ?? []).map(row => row.lead_count);
  const latest = jobs.data?.[0] ?? null;
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    latest: latest && { id: latest.id, status: latest.status, attempts: latest.attempts, error: latest.error, updatedAt: latest.updated_at },
    leads: (jobs.data ?? []).find(job => job.status === "done")?.result?.leads ?? [],
    samples: counts.length,
    forecast: forecast(counts),
    recent: (jobs.data ?? []).map(({ id, status, attempts, updated_at }) => ({ id, status, attempts, updatedAt: updated_at })),
  };
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  const route = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  try {
    if (route === "tick" && req.method === "POST") {
      if (!(await cronAllowed(req))) return json({ error: "Unauthorized" }, 401);
      return json(await runTick(store, runScout as unknown as RunScout));
    }
    if (route === "status" && req.method === "GET") {
      const allowed = await operatorAllowed(req);
      if (allowed === false) return json({ error: "Operator sign-in required" }, 401);
      if (allowed === "forbidden") return json({ error: "Not an authorized operator" }, 403);
      return json(await status());
    }
    return json({ error: "Unknown route" }, 404);
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
