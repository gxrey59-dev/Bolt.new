/*
# Feed trade and transfer alerts into the pit radio alert inbox

1. Automation
- Trigger `trg_withdrawal_alert` (replaces the same-named trigger from the
  operator alerts migration): on INSERT into `withdrawals`, queue an alert
  row in `autocash_game_private.pit_radio_alerts` for each operator, so the
  console's native Notifications (Alert inbox) shows every transfer attempt.
- Trigger `trg_live_trade_alert`: on INSERT or UPDATE of `paper_trades`
  where a LIVE trade just closed (status changed to 'closed'), queue a
  `trade_won` (pnl > 0) or `trade_lost` (pnl <= 0) alert the same way.
2. Notes
- pit_radio_alerts has no default on its bigint id, so rows take
  max(id)+1 per owner. Kind values reuse the table's existing style.
- The in-app console already polls rise_console_snapshot every 5 seconds,
  so these alerts appear natively without any email provider.
- The earlier operator_alerts queue and its cron remain but are no longer
  needed for native delivery; nothing reads them in the UI.
*/

CREATE OR REPLACE FUNCTION public.queue_operator_trade_alerts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, autocash_game_private
AS $$
DECLARE
  kind text;
  pnl numeric;
BEGIN
  IF NEW.is_live IS NOT TRUE OR NEW.status IS DISTINCT FROM 'closed' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'closed' THEN RETURN NEW; END IF;
  pnl := COALESCE(NEW.pnl, 0) + COALESCE(NEW.partial_exit_pnl, 0);
  kind := CASE WHEN pnl > 0 THEN 'trade_won' ELSE 'trade_lost' END;
  INSERT INTO autocash_game_private.pit_radio_alerts (owner_id, job_id, kind, message)
  SELECT op.user_id, NULL, kind,
    CASE WHEN pnl > 0 THEN 'WIN' ELSE 'LOSS' END
    || ': ' || NEW.strategy || ' ' || NEW.side || ' on ' || NEW.symbol
    || ' — P&L ' || CASE WHEN pnl >= 0 THEN '+' ELSE '' END
    || round(pnl::numeric, 4)::text || ' USDT (live)'
  FROM app_operators op;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.queue_operator_trade_alerts() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_live_trade_alert ON paper_trades;
CREATE TRIGGER trg_live_trade_alert
AFTER INSERT OR UPDATE ON paper_trades
FOR EACH ROW EXECUTE FUNCTION public.queue_operator_trade_alerts();

CREATE OR REPLACE FUNCTION public.queue_withdrawal_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, autocash_game_private
AS $$
BEGIN
  INSERT INTO autocash_game_private.pit_radio_alerts (owner_id, job_id, kind, message)
  SELECT op.user_id, NULL, 'transfer_attempted',
    'TRANSFER ATTEMPTED: ' || COALESCE(NEW.amount::text, 'unknown amount') || ' '
    || COALESCE(NEW.token, 'USDT') || ' to ' || COALESCE(NEW.destination_address, 'unspecified')
    || ' on ' || COALESCE(NEW.network, 'unspecified')
    || ' (status: ' || COALESCE(NEW.status, 'unknown') || ')'
  FROM app_operators op;
  RETURN NEW;
END;
$$;
