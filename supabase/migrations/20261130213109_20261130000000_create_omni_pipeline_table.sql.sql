/*
# Create omni_pipeline table (Superteam Earn revenue tracking)

1. Plain-English summary
- Adds one table that tracks each Superteam Earn assignment the OMNI revenue
  adapter works on, through its full lifecycle: discovered, verified, built,
  submitted, accepted, and paid. One row per listing attempt.

2. New Tables
- `omni_pipeline`
  - `id` (uuid, primary key)
  - `slug` (text, unique, not null) — Superteam listing slug, stable identifier
  - `listing_id` (text) — server-side listing id from the API
  - `title` (text)
  - `listing_type` (text) — bounty | project | hackathon
  - `reward_usdt` (numeric) — conservative expected payout, only after funding verified
  - `status` (text, not null, default 'discovered') — discovered | verified | built | submitted | accepted | paid | rejected | skipped
  - `funding_verified` (boolean, not null, default false)
  - `submission_link` (text)
  - `notes` (text)
  - `discovered_at` (timestamptz, default now())
  - `status_changed_at` (timestamptz, default now())
  - `paid_at` (timestamptz)

3. Modified Tables
- None.

4. Security
- RLS enabled.
- SELECT, INSERT, UPDATE for `authenticated` operators only, gated by
  `is_app_operator()` to match the platform-wide operator-only write policy.
- No `anon` policies: this is internal revenue data, not public telemetry.
- `service_role` granted full access for future server-side automation.

5. Important notes
- Status transitions are recorded in `status_changed_at`; no status history
  table yet — audit rows go to `audit_log` if needed later.
*/

CREATE TABLE IF NOT EXISTS omni_pipeline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  listing_id text,
  title text,
  listing_type text CHECK (listing_type IN ('bounty','project','hackathon')),
  reward_usdt numeric(14,2),
  status text NOT NULL DEFAULT 'discovered' CHECK (status IN ('discovered','verified','built','submitted','accepted','paid','rejected','skipped')),
  funding_verified boolean NOT NULL DEFAULT false,
  submission_link text,
  notes text,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

ALTER TABLE omni_pipeline ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON omni_pipeline TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON omni_pipeline TO service_role;

DROP POLICY IF EXISTS "Operators can view omni pipeline" ON omni_pipeline;
CREATE POLICY "Operators can view omni pipeline"
ON omni_pipeline FOR SELECT
TO authenticated
USING (is_app_operator());

DROP POLICY IF EXISTS "Operators can create omni pipeline rows" ON omni_pipeline;
CREATE POLICY "Operators can create omni pipeline rows"
ON omni_pipeline FOR INSERT
TO authenticated
WITH CHECK (is_app_operator());

DROP POLICY IF EXISTS "Operators can update omni pipeline rows" ON omni_pipeline;
CREATE POLICY "Operators can update omni pipeline rows"
ON omni_pipeline FOR UPDATE
TO authenticated
USING (is_app_operator())
WITH CHECK (is_app_operator());

DROP POLICY IF EXISTS "Operators can delete omni pipeline rows" ON omni_pipeline;
CREATE POLICY "Operators can delete omni pipeline rows"
ON omni_pipeline FOR DELETE
TO authenticated
USING (is_app_operator());
