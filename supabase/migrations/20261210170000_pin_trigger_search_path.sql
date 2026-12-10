/*
# Security advisor review (Dec 10)

1. Fix: function_search_path_mutable
- public.ai_gateway_touch_updated_at is a trigger function with no pinned
  search_path. It only calls now() (pg_catalog), so pin it to an empty path.
  Trigger functions are not called through the API, so EXECUTE is revoked from
  browser roles as well.

2. Reviewed, intentionally unchanged: authenticated_security_definer_function_executable
- rise_console_control, rise_console_snapshot, rise_engine_status, rise_forge_create,
  rise_forge_download, rise_forge_recent, rise_god_mode, rise_omni_control,
  rise_scanner_heartbeat, rise_taskmarket_opportunities: each rejects any caller
  that is not an app operator before doing anything (is_app_operator()), has a
  pinned search_path, and is not executable by anon. They are the operator
  cockpit's RPC surface.
- is_app_operator() and has_active_signal_subscription() only report on the
  caller's own account (auth.uid()); RLS policies and the Signals Pro paywall
  depend on calling them.

3. Not fixable in SQL: auth_leaked_password_protection is an Auth dashboard setting.
*/

ALTER FUNCTION public.ai_gateway_touch_updated_at() SET search_path = '';
REVOKE EXECUTE ON FUNCTION public.ai_gateway_touch_updated_at() FROM PUBLIC, anon, authenticated;
