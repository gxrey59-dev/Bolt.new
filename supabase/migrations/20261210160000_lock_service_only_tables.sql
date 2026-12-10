/*
# Lock down service-only tables (security advisor: RLS disabled in public)

1. Problem
- capital_agent_plans, rent_reclaim_scans and rent_reclaim_items were created
  without row level security, and anon/authenticated held full privileges on
  them, so anyone with the public site key could read, insert, update or delete.

2. Who needs access
- Only the capital-agent and rent-reclaim-bot Edge Functions, which use the
  service-role client (it bypasses RLS). The browser app never reads these tables.

3. Change
- Enable RLS with no policies and revoke all browser privileges: service-only,
  the same pattern as internal_secrets and the god_mutant tables.
- multihopper_routes already has RLS with an operator-only policy for
  authenticated users; anon's unused privileges are revoked as defense in depth.

All three tables were empty when this was written; no data changes.
*/

ALTER TABLE public.capital_agent_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_reclaim_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_reclaim_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.capital_agent_plans, public.rent_reclaim_scans, public.rent_reclaim_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.capital_agent_plans, public.rent_reclaim_scans, public.rent_reclaim_items TO service_role;

REVOKE ALL ON public.multihopper_routes FROM anon;
