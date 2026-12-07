/*
# Vault Overseer sandbox tables

Isolated simulation state for God Mode. These tables NEVER hold real
money state: no real ledger rows, no real Stripe events, no real USDC,
no real escrow. The overseer Edge Function may only insert into these
four sandbox tables plus overseer_audit_events; the client sandbox
ledger is in-memory/local until this migration is applied and the
function is deployed.

Security:
- RLS enabled on every table.
- SELECT/INSERT/UPDATE/DELETE for `authenticated` operators only, gated
  by `is_app_operator()`.
- No `anon` policies.
- `service_role` granted full access for the overseer function.

NOT YET APPLIED. Apply with: supabase db push
*/

begin;

create table if not exists public.overseer_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  capability text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  exit_confirmation text
);

create table if not exists public.sandbox_ledger (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,
  kind text not null check (kind in ('receipt', 'sweep', 'adjustment', 'injected-failure')),
  amount_usdc numeric(14, 6) not null default 0,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sandbox_payments (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  simulated_outcome text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sandbox_wallets (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,
  address text not null,
  network text not null default 'base',
  simulated_balance_usdc numeric(14, 6) not null default 0,
  policy_simulation text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sandbox_escrow (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,
  listing_id text not null,
  lock_state text not null check (lock_state in ('locked', 'preflight', 'released')),
  mismatch_drill text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.overseer_audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  capability text not null,
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);

alter table public.overseer_sessions enable row level security;
alter table public.sandbox_ledger enable row level security;
alter table public.sandbox_payments enable row level security;
alter table public.sandbox_wallets enable row level security;
alter table public.sandbox_escrow enable row level security;
alter table public.overseer_audit_events enable row level security;

grant select, insert, update, delete on public.overseer_sessions to authenticated;
grant select, insert, update, delete on public.sandbox_ledger to authenticated;
grant select, insert, update, delete on public.sandbox_payments to authenticated;
grant select, insert, update, delete on public.sandbox_wallets to authenticated;
grant select, insert, update, delete on public.sandbox_escrow to authenticated;
grant select, insert on public.overseer_audit_events to authenticated;
grant select, insert, update, delete on public.overseer_sessions to service_role;
grant select, insert, update, delete on public.sandbox_ledger to service_role;
grant select, insert, update, delete on public.sandbox_payments to service_role;
grant select, insert, update, delete on public.sandbox_wallets to service_role;
grant select, insert, update, delete on public.sandbox_escrow to service_role;
grant select, insert, update, delete on public.overseer_audit_events to service_role;

drop policy if exists "Operators only" on public.overseer_sessions;
create policy "Operators only"
  on public.overseer_sessions for all to authenticated
  using (is_app_operator()) with check (is_app_operator());
drop policy if exists "Operators only" on public.sandbox_ledger;
create policy "Operators only"
  on public.sandbox_ledger for all to authenticated
  using (is_app_operator()) with check (is_app_operator());
drop policy if exists "Operators only" on public.sandbox_payments;
create policy "Operators only"
  on public.sandbox_payments for all to authenticated
  using (is_app_operator()) with check (is_app_operator());
drop policy if exists "Operators only" on public.sandbox_wallets;
create policy "Operators only"
  on public.sandbox_wallets for all to authenticated
  using (is_app_operator()) with check (is_app_operator());
drop policy if exists "Operators only" on public.sandbox_escrow;
create policy "Operators only"
  on public.sandbox_escrow for all to authenticated
  using (is_app_operator()) with check (is_app_operator());

drop policy if exists "Operators can view overseer audit" on public.overseer_audit_events;
create policy "Operators can view overseer audit"
  on public.overseer_audit_events for select to authenticated using (is_app_operator());
drop policy if exists "Operators can write overseer audit" on public.overseer_audit_events;
create policy "Operators can write overseer audit"
  on public.overseer_audit_events for insert to authenticated with check (is_app_operator());

commit;
