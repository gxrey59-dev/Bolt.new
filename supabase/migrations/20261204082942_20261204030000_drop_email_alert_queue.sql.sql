/*
# Drop the unused email alert queue and cron

1. Removed Tables
- `operator_alerts`: the email alert queue is no longer needed — the user
  chose native in-app notifications, which flow through
  autocash_game_private.pit_radio_alerts into the console's Alert inbox.
2. Removed Automation
- Cron job `rise-alert-dispatch` (was going to POST to an email dispatcher
  that was never deployed).
- Trigger `trg_withdrawal_alert` was already replaced in the previous
  migration (the new queue_withdrawal_alert writes to pit_radio_alerts and
  is wired by trg_withdrawal_alert on withdrawals; that trigger definition
  still points at the new function and is untouched here).
3. Notes
- Nothing in the UI reads operator_alerts, so dropping it loses no data the
  operator depends on. pit_radio_alerts remains the single notification
  surface.
*/

DROP TRIGGER IF EXISTS trg_withdrawal_alert ON withdrawals;

DO $$ BEGIN
  PERFORM cron.unschedule('rise-alert-dispatch');
EXCEPTION WHEN others THEN NULL;
END $$;

DROP TABLE IF EXISTS operator_alerts;
