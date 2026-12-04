/*
# Operator email alerts (trade wins/losses + transfer attempts)

1. New Tables
- `operator_alerts`: queue of operator notifications.
  - `id` (uuid, primary key)
  - `kind` (text): 'trade_won' | 'trade_lost' | 'transfer_attempted'
  - `subject` (text): email subject line
  - `body` (text): email body text
  - `created_at` (timestamptz, default now())
  - `notified_at` (timestamptz, null until the dispatcher emails it)
  - `notify_error` (text): last delivery error, if any
2. Security
- RLS enabled on `operator_alerts` with NO policies: only the service role
  (edge functions, via the migration trigger) can read or write it. The
  browser Data API gets no grant at all.
- No grants to anon/authenticated: the queue is server-only.
3. Automation
- Trigger `trg_withdrawal_alert`: whenever a row is inserted into the
  existing `withdrawals` table (any transfer attempt that creates a
  withdrawal record), a `transfer_attempted` alert is queued automatically.
- Cron job `rise-alert-dispatch` runs every 5 minutes and POSTs to the
  `alert-dispatch` edge function with the `harvest_cron` internal secret
  (the same secret the existing profit-harvest cron uses, checked
  timing-safe inside the function).
4. Notes
- Email delivery waits on a RESEND_API_KEY edge secret. Until it is set,
  queued alerts stay pending with no data loss and send once the key exists.
- The dispatcher marks each alert `notified_at` only after a 2xx reply from
  the email provider; failures are stored in `notify_error` and retried on
  the next pass.
*/

CREATE TABLE IF NOT EXISTS operator_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('trade_won','trade_lost','transfer_attempted')),
  subject text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  notify_error text
);

ALTER TABLE operator_alerts ENABLE ROW LEVEL SECURITY;
-- Intentionally no policies and no grants: service role only.

CREATE OR REPLACE FUNCTION public.queue_withdrawal_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO operator_alerts (kind, subject, body)
  VALUES (
    'transfer_attempted',
    'RISE Vault: transfer attempted (' || COALESCE(NEW.token, 'USDT') || ' ' || COALESCE(NEW.amount::text, '?') || ')',
    'A transfer of ' || COALESCE(NEW.amount::text, 'unknown amount') || ' ' || COALESCE(NEW.token, 'USDT')
      || ' to ' || COALESCE(NEW.destination_address, 'unspecified') || ' on ' || COALESCE(NEW.network, 'unspecified')
      || ' was attempted (status: ' || COALESCE(NEW.status, 'unknown') || ').'
  );
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.queue_withdrawal_alert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_withdrawal_alert ON withdrawals;
CREATE TRIGGER trg_withdrawal_alert
AFTER INSERT ON withdrawals
FOR EACH ROW EXECUTE FUNCTION public.queue_withdrawal_alert();

DO $$ BEGIN
  PERFORM cron.unschedule('rise-alert-dispatch');
EXCEPTION WHEN others THEN NULL;
END $$;

SELECT cron.schedule(
  'rise-alert-dispatch',
  '*/5 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/alert-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM internal_secrets WHERE name = 'harvest_cron')
    ),
    body := '{}'::jsonb
  );
  $cron$
);
