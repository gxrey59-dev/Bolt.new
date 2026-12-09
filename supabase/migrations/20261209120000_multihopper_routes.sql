-- MultiHopper routed payouts (Build & Route Challenge, Superteam Earn).
-- One row per transfer created through the multihopper edge function.
-- The function writes via the service-role client; operators read via RLS.
-- Nothing here moves funds: a row only records a planned route. Execution
-- happens on chain after the operator signs the prepare bundle.

create table if not exists public.multihopper_routes (
  id uuid primary key default gen_random_uuid(),
  external_id text not null unique,
  transfer_id bigint,
  mode text not null check (mode in ('test', 'live')),
  token_mint text not null,
  token_symbol text,
  amount_raw text not null,
  amount_tokens text not null,
  source_owner text not null,
  recipient_wallet text,
  destinations jsonb,
  hops integer not null default 3,
  arrival_seconds integer,
  status text not null default 'created',
  fee_estimate jsonb,
  live jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists multihopper_routes_transfer_id_idx
  on public.multihopper_routes (transfer_id);
create index if not exists multihopper_routes_status_idx
  on public.multihopper_routes (status);
create index if not exists multihopper_routes_created_at_idx
  on public.multihopper_routes (created_at desc);

alter table public.multihopper_routes enable row level security;

grant select, insert, update, delete on public.multihopper_routes to authenticated;
grant select, insert, update, delete on public.multihopper_routes to service_role;

drop policy if exists "Operators only" on public.multihopper_routes;
create policy "Operators only"
  on public.multihopper_routes for all to authenticated
  using (is_app_operator()) with check (is_app_operator());
