/*
# God-Mutant: durable server-side worker runtime

Replaces the local-file worker state (scripts/god-mutant-worker.mjs) with
Postgres, so the hourly RISE opportunity scout survives restarts and cannot run
twice.

1. Tables (service role only; RLS on, no browser policies)
- god_mutant_jobs: one row per hourly job. Zero-cost kinds only (`cost = 0`).
  `status` queued/running/done/failed, `attempts` (max 3), `lease_until`.
- god_mutant_history: lead counts per completed live scan, for the trend forecast.
- god_mutant_scout_checkpoint: the scout's last good listing rows (single row),
  used when the public feed is down (48 h maximum age, enforced by the scout).

2. Functions (service role only)
- god_mutant_claim(id, kind, lease): inserts the job if new, then claims it only
  when queued, failed with attempts left, or running with an expired lease.
  Row locking makes concurrent claims of the same job return no row.
- god_mutant_finish(id, attempt, ...): completes only the claim it was given
  (`attempts` is the fencing token), so a runner whose lease expired cannot
  overwrite a newer run. Prunes jobs older than 14 days and history beyond 168.

3. Schedule
- `god-mutant-tick` every 15 minutes calls the god-mutant function with a
  server-only secret. The first tick in an hour runs the scout; later ticks in
  the same hour skip it, or retry it after a failure (up to 3 attempts).

No trading, spending, transfers or submissions. The scout only reads public listings.
*/

CREATE TABLE IF NOT EXISTS public.god_mutant_jobs (
  id text PRIMARY KEY CHECK (id ~ '^[a-z]+-[0-9]{1,12}$'),
  kind text NOT NULL CHECK (kind IN ('scout')),
  cost numeric NOT NULL DEFAULT 0 CHECK (cost = 0),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_until timestamptz,
  result jsonb,
  error text CHECK (error IS NULL OR length(error) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.god_mutant_history (
  job_id text PRIMARY KEY REFERENCES public.god_mutant_jobs(id) ON DELETE CASCADE,
  observed_at timestamptz NOT NULL,
  lead_count integer NOT NULL CHECK (lead_count >= 0),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.god_mutant_scout_checkpoint (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.god_mutant_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.god_mutant_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.god_mutant_scout_checkpoint ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.god_mutant_jobs, public.god_mutant_history, public.god_mutant_scout_checkpoint FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.god_mutant_jobs, public.god_mutant_history, public.god_mutant_scout_checkpoint TO service_role;

CREATE OR REPLACE FUNCTION public.god_mutant_claim(p_id text, p_kind text, p_lease_seconds integer DEFAULT 300)
RETURNS SETOF public.god_mutant_jobs
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'lease must be 30-900 seconds';
  END IF;
  INSERT INTO god_mutant_jobs (id, kind) VALUES (p_id, p_kind) ON CONFLICT (id) DO NOTHING;
  RETURN QUERY
    UPDATE god_mutant_jobs
       SET status = 'running', attempts = attempts + 1, error = NULL,
           lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
     WHERE id = p_id AND kind = p_kind AND attempts < 3
       AND (status IN ('queued', 'failed') OR (status = 'running' AND lease_until < now()))
    RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.god_mutant_finish(
  p_id text, p_attempt integer, p_ok boolean, p_result jsonb, p_error text,
  p_observed_at timestamptz, p_lead_count integer
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE god_mutant_jobs
     SET status = CASE WHEN p_ok THEN 'done' ELSE 'failed' END,
         result = CASE WHEN p_ok THEN p_result ELSE NULL END,
         error = CASE WHEN p_ok THEN NULL ELSE left(coalesce(p_error, 'failed'), 500) END,
         lease_until = NULL, updated_at = now()
   WHERE id = p_id AND status = 'running' AND attempts = p_attempt;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_ok THEN
    INSERT INTO god_mutant_history (job_id, observed_at, lead_count)
    VALUES (p_id, p_observed_at, p_lead_count) ON CONFLICT (job_id) DO NOTHING;
  END IF;
  DELETE FROM god_mutant_jobs WHERE created_at < now() - interval '14 days';
  DELETE FROM god_mutant_history WHERE job_id NOT IN (
    SELECT job_id FROM god_mutant_history ORDER BY observed_at DESC LIMIT 168);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.god_mutant_claim(text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.god_mutant_finish(text, integer, boolean, jsonb, text, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.god_mutant_claim(text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.god_mutant_finish(text, integer, boolean, jsonb, text, timestamptz, integer) TO service_role;

INSERT INTO public.internal_secrets (name, value)
VALUES ('god_mutant_cron', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (name) DO NOTHING;

SELECT cron.schedule(
  'god-mutant-tick',
  '*/15 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/god-mutant/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.internal_secrets WHERE name = 'god_mutant_cron')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $cron$
);
