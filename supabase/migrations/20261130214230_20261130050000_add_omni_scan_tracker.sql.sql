/*
# Add omni_pipeline last_checked_at and enable scan-tracking upserts

1. Plain-English summary
- Adds a timestamp column to the omni_pipeline table so recurring scans can be
  recorded durably: one tracking row per scan run, keyed by a fixed slug.
- Backfills the tracking row so it exists from this point forward.

2. Modified Tables
- `omni_pipeline`: new `last_checked_at` column (timestamptz, nullable),
  backfilled on the tracking row.

3. Security
- No policy changes: the table already grants SELECT/INSERT/UPDATE to
  authenticated operators via is_app_operator(), and full access to
  service_role for server-side automation.

4. Important notes
- The tracking row uses slug '__omni_scan_tracker__', a value no real listing
  will ever use; it keeps scan history in one durable place without a new table.
*/

ALTER TABLE omni_pipeline ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;

INSERT INTO omni_pipeline (slug, notes, last_checked_at)
VALUES ('__omni_scan_tracker__', 'Scan heartbeat row: notes field holds latest scan status (last run, listings found). One row only.', now())
ON CONFLICT (slug) DO NOTHING;

UPDATE omni_pipeline
SET listing_id = NULL,
    title = 'OMNI scan tracker',
    status = 'discovered'
WHERE slug = '__omni_scan_tracker__';
