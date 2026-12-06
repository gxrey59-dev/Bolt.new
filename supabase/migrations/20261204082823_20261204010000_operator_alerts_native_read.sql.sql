/*
# Native operator alerts (read access for the Notifications panel)

1. Modified Tables
- `operator_alerts`: adds a SELECT policy so signed-in operators can read
  the alert queue directly from the browser for the native Notifications
  panel. Writes remain service-role only (trading engine + trigger).
2. Security
- SELECT policy scoped TO authenticated and gated on public.is_app_operator(),
  matching the existing operator-gate pattern used across this project.
- No INSERT/UPDATE/DELETE policies: the browser can never forge or modify
  alerts; the queue is fed server-side only.
*/

DROP POLICY IF EXISTS "Operators read native alerts" ON operator_alerts;
CREATE POLICY "Operators read native alerts"
ON operator_alerts FOR SELECT
TO authenticated
USING (public.is_app_operator());
