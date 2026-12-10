/*
# God-Mutant earning pipeline: opportunity queue

1. Table god_mutant_opportunities (service role only; RLS on, no browser policies)
- One row per external listing (source, external_id). The worker records what it
  found (title, reward, deadline, competition, fit and score) and keeps it fresh.
- status: found → approved | skipped; approved → submitted | skipped;
  submitted → accepted | skipped; accepted → paid. found/approved past the
  deadline become expired. Only an operator moves a row past "found".
- Evidence is mandatory: submitted needs a submission URL; paid needs a positive
  amount and a payment reference. Nothing counts as revenue without both.

2. Functions (service role only)
- god_mutant_record_opportunities(rows): upsert found listings, refresh their
  facts without touching operator decisions, expire stale found/approved rows.
- god_mutant_set_opportunity(id, status, operator, url, amount, reference):
  allowed transitions only, with evidence checks; records who and when.

No applications are sent by this system. Submitting happens outside it, by a person.
*/

CREATE TABLE IF NOT EXISTS public.god_mutant_opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('superteam')),
  external_id text NOT NULL CHECK (external_id ~ '^[a-z0-9][a-z0-9-]{1,140}$'),
  url text NOT NULL CHECK (url ~ '^https://'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  sponsor text,
  reward numeric NOT NULL CHECK (reward > 0),
  token text NOT NULL CHECK (length(token) BETWEEN 1 AND 12),
  deadline timestamptz NOT NULL,
  submissions integer NOT NULL DEFAULT 0 CHECK (submissions >= 0),
  fit smallint NOT NULL CHECK (fit BETWEEN 1 AND 3),
  fit_label text,
  score numeric NOT NULL,
  status text NOT NULL DEFAULT 'found' CHECK (status IN ('found', 'approved', 'skipped', 'submitted', 'accepted', 'paid', 'expired')),
  submission_url text CHECK (submission_url IS NULL OR submission_url ~ '^https://'),
  paid_amount numeric CHECK (paid_amount IS NULL OR paid_amount > 0),
  paid_reference text CHECK (paid_reference IS NULL OR length(paid_reference) BETWEEN 4 AND 200),
  decided_by uuid,
  decided_at timestamptz,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_id),
  CHECK (status NOT IN ('submitted', 'accepted', 'paid') OR submission_url IS NOT NULL),
  CHECK (status <> 'paid' OR (paid_amount IS NOT NULL AND paid_reference IS NOT NULL))
);

ALTER TABLE public.god_mutant_opportunities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.god_mutant_opportunities FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.god_mutant_opportunities TO service_role;

CREATE OR REPLACE FUNCTION public.god_mutant_record_opportunities(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE recorded integer;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 25 THEN
    RAISE EXCEPTION 'expected an array of at most 25 opportunities';
  END IF;
  INSERT INTO god_mutant_opportunities AS o
    (source, external_id, url, title, sponsor, reward, token, deadline, submissions, fit, fit_label, score)
  SELECT r->>'source', r->>'externalId', r->>'url', r->>'title', nullif(r->>'sponsor', ''),
         (r->>'reward')::numeric, r->>'token', (r->>'deadline')::timestamptz,
         coalesce((r->>'submissions')::integer, 0), (r->>'fit')::smallint, r->>'fitLabel', (r->>'score')::numeric
    FROM jsonb_array_elements(p_rows) AS r
  ON CONFLICT (source, external_id) DO UPDATE
    SET title = EXCLUDED.title, sponsor = EXCLUDED.sponsor, reward = EXCLUDED.reward, token = EXCLUDED.token,
        deadline = EXCLUDED.deadline, submissions = EXCLUDED.submissions, fit = EXCLUDED.fit,
        fit_label = EXCLUDED.fit_label, score = EXCLUDED.score, last_seen = now();
  GET DIAGNOSTICS recorded = ROW_COUNT;
  UPDATE god_mutant_opportunities SET status = 'expired'
   WHERE status IN ('found', 'approved') AND deadline < now();
  RETURN recorded;
END;
$$;

CREATE OR REPLACE FUNCTION public.god_mutant_set_opportunity(
  p_id uuid, p_status text, p_operator uuid,
  p_submission_url text DEFAULT NULL, p_paid_amount numeric DEFAULT NULL, p_paid_reference text DEFAULT NULL
)
RETURNS public.god_mutant_opportunities
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE current_row god_mutant_opportunities; updated god_mutant_opportunities;
BEGIN
  IF p_operator IS NULL THEN RAISE EXCEPTION 'operator required'; END IF;
  SELECT * INTO current_row FROM god_mutant_opportunities WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'opportunity not found'; END IF;
  IF NOT (
       (current_row.status = 'found' AND p_status IN ('approved', 'skipped'))
    OR (current_row.status = 'approved' AND p_status IN ('submitted', 'skipped'))
    OR (current_row.status = 'submitted' AND p_status IN ('accepted', 'skipped'))
    OR (current_row.status = 'accepted' AND p_status = 'paid')
  ) THEN
    RAISE EXCEPTION 'cannot move % to %', current_row.status, p_status;
  END IF;
  UPDATE god_mutant_opportunities
     SET status = p_status, decided_by = p_operator, decided_at = now(),
         submission_url = CASE WHEN p_status = 'submitted' THEN p_submission_url ELSE submission_url END,
         paid_amount = CASE WHEN p_status = 'paid' THEN p_paid_amount ELSE paid_amount END,
         paid_reference = CASE WHEN p_status = 'paid' THEN p_paid_reference ELSE paid_reference END
   WHERE id = p_id
  RETURNING * INTO updated;
  RETURN updated;
END;
$$;

REVOKE ALL ON FUNCTION public.god_mutant_record_opportunities(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.god_mutant_set_opportunity(uuid, text, uuid, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.god_mutant_record_opportunities(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.god_mutant_set_opportunity(uuid, text, uuid, text, numeric, text) TO service_role;
