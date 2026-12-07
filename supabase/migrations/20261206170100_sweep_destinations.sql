/*
# Sweep destinations — manual, operator-only

Records where a MANUAL revenue sweep may go. This table only RECORDS
destinations; it moves nothing. A sweep still requires the operator to
review and sign in their own wallet, on Base, outside God Mode, through
the existing manual sweep flow (ManualRevenueSweep + vault-finance).

Seed row: Binance.US, USDC on Base, address supplied by Popeye and
CONFIRMED by him on 2026-12-06 as a USDC on Base address. Binance.US
accepts USDC deposits on Base; the sweep sends USDC on Base only, so
the network matches. Coinbase is the alternate destination — no address
is on file; Popeye must paste it from inside his Coinbase account with
Base selected.

Backend step that remains (see docs/OVERSEER.md): vault-finance
`prepare` currently pays only the secondary EVM wallet. Until it
accepts a validated row from this table as the recipient, sweeps still
go to the secondary wallet — the picker must keep saying so.

Security: RLS enabled; operators only via is_app_operator(); no anon
policies; service_role full access.

NOT YET APPLIED. Apply with: supabase db push
*/

begin;

create table if not exists public.sweep_destinations (
  id uuid primary key default gen_random_uuid(),
  exchange text not null check (exchange in ('binance-us', 'coinbase')),
  address text not null check (address ~ '^0x[0-9a-fA-F]{40}$'),
  network text not null default 'base' check (network = 'base'),
  asset text not null default 'USDC' check (asset = 'USDC'),
  confirmed_by_owner boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (exchange, address)
);

alter table public.sweep_destinations enable row level security;

grant select, insert, update, delete on public.sweep_destinations to authenticated;
grant select, insert, update, delete on public.sweep_destinations to service_role;

drop policy if exists "Operators only" on public.sweep_destinations;
create policy "Operators only"
  on public.sweep_destinations for all to authenticated
  using (is_app_operator()) with check (is_app_operator());

-- Configured destination, supplied + confirmed by Popeye 2026-12-06.
-- USDC on Base. Nothing has been moved to it.
insert into public.sweep_destinations (exchange, address, network, asset, confirmed_by_owner)
values ('binance-us', '0xb4d70fcFE953b9a563DD96Ee59D17082Db253098', 'base', 'USDC', true)
on conflict (exchange, address) do nothing;

commit;
