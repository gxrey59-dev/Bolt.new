-- Capital agent plans (OOBE challenge) + rent-reclaim scans (Kora tool).
-- Persistence is best-effort in both functions; tables only need to exist.
create table if not exists public.capital_agent_plans (
  id uuid primary key default gen_random_uuid(),
  plan_id text not null unique,
  mode text not null,
  total_usd numeric not null,
  reserve_usd numeric not null,
  deployable_usd numeric not null,
  legs jsonb not null default '[]'::jsonb,
  guardrails jsonb not null default '{}'::jsonb,
  checks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.rent_reclaim_scans (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  network text not null,
  mode text not null,
  summary jsonb not null default '{}'::jsonb,
  sol_balance numeric,
  created_at timestamptz not null default now()
);

create table if not exists public.rent_reclaim_items (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  network text not null,
  address text not null,
  program text not null,
  owner text not null,
  mint text not null,
  token_balance_raw text not null,
  state text not null,
  rent_lamports bigint not null,
  last_activity_days_ago numeric,
  status text not null,
  reason text not null,
  created_at timestamptz not null default now()
);
