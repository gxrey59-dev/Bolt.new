import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { runScout } from "../../../scripts/rise-soldiers.mjs";
import { forecast } from "../../../scripts/god-mutant-runtime.mjs";
import { designOpportunities } from "../../../scripts/opportunity-scout.mjs";
import { runTick, type FindOpportunities, type RunScout, type Store } from "./core.ts";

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

/** The operator's user id, false when signed out, "forbidden" when signed in but not an operator. */
async function operatorAllowed(req: Request): Promise<string | false | "forbidden"> {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!token) return false;
  const { data: user } = await supabase.auth.getUser(token);
  if (!user.user) return false;
  const { data, error } = await supabase.from("app_operators").select("user_id").eq("user_id", user.user.id).maybeSingle();
  if (error) throw new Error(`Operator check failed: ${error.message}`);
  return data ? user.user.id : "forbidden";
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
  async recordOpportunities(rows) {
    const { data, error } = await supabase.rpc("god_mutant_record_opportunities", { p_rows: rows });
    if (error) throw new Error(`Opportunity record failed: ${error.message}`);
    return Number(data) || 0;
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

const OPEN = ["found", "approved", "submitted", "accepted"];
const HOUR = 3_600_000;

async function status() {
  const [jobs, history, opportunities] = await Promise.all([
    supabase.from("god_mutant_jobs").select("id,status,attempts,error,updated_at,result").order("created_at", { ascending: false }).limit(336),
    supabase.from("god_mutant_history").select("observed_at,lead_count").order("observed_at", { ascending: true }).limit(168),
    supabase.from("god_mutant_opportunities")
      .select("id,url,title,sponsor,reward,token,deadline,submissions,fit_label,score,status,submission_url,paid_amount,paid_reference,decided_at")
      .order("score", { ascending: false }).limit(200),
  ]);
  const failure = jobs.error ?? history.error ?? opportunities.error;
  if (failure) throw new Error(failure.message);
  const jobRows = jobs.data ?? [];
  const counts = (history.data ?? []).map(row => row.lead_count);
  const latest = jobRows[0] ?? null;
  const opps = opportunities.data ?? [];
  const byStatus = Object.fromEntries(["found", "approved", "skipped", "submitted", "accepted", "paid", "expired"]
    .map(state => [state, opps.filter(o => o.status === state).length]));
  const paidByToken: Record<string, number> = {};
  for (const o of opps) if (o.status === "paid" && o.paid_reference) paidByToken[o.token] = (paidByToken[o.token] ?? 0) + Number(o.paid_amount);
  const lastRunAgeMs = latest ? Date.now() - Date.parse(latest.updated_at) : null;
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    latest: latest && { id: latest.id, status: latest.status, attempts: latest.attempts, error: latest.error, updatedAt: latest.updated_at },
    leads: jobRows.find(job => job.status === "done")?.result?.leads ?? [],
    samples: counts.length,
    forecast: forecast(counts),
    ops: {
      health: lastRunAgeMs === null ? "not-started" : lastRunAgeMs <= 75 * 60_000 ? "healthy" : "stale",
      lastRunAt: latest?.updated_at ?? null,
      jobs: {
        done: jobRows.filter(job => job.status === "done").length,
        failed: jobRows.filter(job => job.status === "failed").length,
        recovered: jobRows.filter(job => job.status === "done" && job.attempts > 1).length,
        windowHours: latest ? Math.max(1, Math.round((Date.now() - Date.parse(jobRows.at(-1)!.updated_at)) / HOUR)) : 0,
      },
      opportunities: byStatus,
      verifiedRevenue: paidByToken,
      operatingCost: "$0 — public feed, no paid APIs or services",
    },
    opportunities: opps.filter(o => OPEN.includes(o.status)).slice(0, 15).map(o => ({
      id: o.id, url: o.url, title: o.title, sponsor: o.sponsor, reward: Number(o.reward), token: o.token, deadline: o.deadline,
      submissions: o.submissions, fitLabel: o.fit_label, score: Number(o.score), status: o.status, submissionUrl: o.submission_url,
    })),
  };
}

const NEXT = new Set(["approved", "skipped", "submitted", "accepted", "paid"]);

async function setOpportunity(req: Request, operator: string) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" && /^[0-9a-f-]{36}$/.test(body.id) ? body.id : null;
  const next = typeof body?.status === "string" && NEXT.has(body.status) ? body.status : null;
  if (!id || !next) return json({ error: "Expected an opportunity id and a next status" }, 400);
  const url = typeof body?.submissionUrl === "string" ? body.submissionUrl.trim() : "";
  const amount = Number(body?.paidAmount);
  const reference = typeof body?.paidReference === "string" ? body.paidReference.trim() : "";
  if (next === "submitted" && !/^https:\/\/\S{4,300}$/.test(url)) return json({ error: "A submitted entry needs its https link" }, 400);
  if (next === "paid" && (!(amount > 0) || reference.length < 4 || reference.length > 200)) {
    return json({ error: "A paid entry needs the amount received and a payment reference (transaction or invoice id)" }, 400);
  }
  const { data, error } = await supabase.rpc("god_mutant_set_opportunity", {
    p_id: id, p_status: next, p_operator: operator,
    p_submission_url: next === "submitted" ? url : null,
    p_paid_amount: next === "paid" ? amount : null,
    p_paid_reference: next === "paid" ? reference : null,
  });
  if (error) return json({ error: error.message }, 409);
  return json({ ok: true, id: data.id, status: data.status });
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  const route = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  try {
    if (route === "tick" && req.method === "POST") {
      if (!(await cronAllowed(req))) return json({ error: "Unauthorized" }, 401);
      return json(await runTick(store, runScout as unknown as RunScout, Date.now, designOpportunities as unknown as FindOpportunities));
    }
    if ((route === "status" && req.method === "GET") || (route === "opportunity" && req.method === "POST")) {
      const allowed = await operatorAllowed(req);
      if (allowed === false) return json({ error: "Operator sign-in required" }, 401);
      if (allowed === "forbidden") return json({ error: "Not an authorized operator" }, 403);
      return route === "status" ? json(await status()) : await setOpportunity(req, allowed);
    }
    return json({ error: "Unknown route" }, 404);
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Unexpected error" }, 502);
  }
});
