begin;

-- The client subscribes to a single channel. No receipt, job, wallet, user, or message fields
-- are published. The separately authorized snapshot supplies the data for all cockpit zones.
create table public.pit_change_pulse(
  revision bigint generated always as identity primary key,
  changed_at timestamptz not null default now()
);
alter table public.pit_change_pulse enable row level security;
revoke all on public.pit_change_pulse from public,anon,authenticated;
grant select on public.pit_change_pulse to authenticated;
create policy pit_operator_pulse on public.pit_change_pulse for select to authenticated using((select public.is_app_operator()));
do $$begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.pit_change_pulse;
  end if;
end$$;
create function autocash_game_private.pit_pulse()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.pit_change_pulse default values;
  return null;
end $$;
revoke all on function autocash_game_private.pit_pulse() from public,anon,authenticated;

create trigger pit_pulse_router after insert on autocash_game_private.pit_router_runs
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_control after update on autocash_game_private.pit_agent_control
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_pack after insert or update on autocash_game_private.pit_packs
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_receipt after insert or update on autocash_game_private.agent_merchant_receipts
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_radio_device after insert or update on autocash_game_private.pit_radio_devices
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_radio_job after insert or update on autocash_game_private.pit_radio_jobs
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_radio_message after insert on autocash_game_private.pit_radio_messages
  for each statement execute function autocash_game_private.pit_pulse();
create trigger pit_pulse_radio_alert after insert or update on autocash_game_private.pit_radio_alerts
  for each statement execute function autocash_game_private.pit_pulse();

-- Two-line journal entries are represented as a single atomic debit/credit pair.
-- Book each currency separately; never add USD cents to USDC atomic units.
create table autocash_game_private.pit_journal(
  provider text not null,
  source_key text not null,
  currency text not null check(currency in('USD','USDC')),
  amount_minor bigint not null check(amount_minor>0),
  debit_account text not null,
  credit_account text not null,
  posted_at timestamptz not null default now(),
  primary key(provider,source_key),
  check(debit_account<>credit_account)
);
alter table autocash_game_private.pit_journal enable row level security;
revoke all on autocash_game_private.pit_journal from public,anon,authenticated;

create function autocash_game_private.pit_journal_post()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if TG_TABLE_NAME='agent_merchant_receipts' then
    if new.settled_at is not null then
    insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account,posted_at)
    values('base-merchant',new.payer||':'||new.nonce,'USDC',new.amount_minor,'base_receipts_pending_finality','merchant_report_income',new.settled_at)
    on conflict do nothing;
    end if;
  elsif TG_TABLE_NAME='pit_packs' then
    if new.pi is not null and new.state in ('paid','void') then
      insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account)
      values('stripe-pack',new.pi,'USD',new.amount,'stripe_clearing','prepaid_credit_liability') on conflict do nothing;
    end if;
  end if;
  return null;
end $$;
revoke all on function autocash_game_private.pit_journal_post() from public,anon,authenticated;

create trigger pit_journal_base after insert or update of settled_at on autocash_game_private.agent_merchant_receipts
  for each row execute function autocash_game_private.pit_journal_post();
create trigger pit_journal_stripe after insert or update of state on autocash_game_private.pit_packs
  for each row execute function autocash_game_private.pit_journal_post();
insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account,posted_at)
  select 'base-merchant',payer||':'||nonce,'USDC',amount_minor,'base_receipts_pending_finality','merchant_report_income',settled_at
  from autocash_game_private.agent_merchant_receipts where settled_at is not null on conflict do nothing;
insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account,posted_at)
  select 'stripe-pack',pi,'USD',amount,'stripe_clearing','prepaid_credit_liability',created_at
  from autocash_game_private.pit_packs where pi is not null and state in ('paid','void') on conflict do nothing;

create function public.rise_pit_journal_summary(actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'baseConfirmedMinor',(select coalesce(sum(amount_minor),0) from autocash_game_private.pit_journal where provider='base-merchant'),
    'stripePackGrossCents',(select coalesce(sum(j.amount_minor),0) from autocash_game_private.pit_journal j
      join autocash_game_private.pit_packs p on p.pi=j.source_key where j.provider='stripe-pack' and p.user_id=actor),
    'refundedOrHeldPacks',(select count(*) from autocash_game_private.pit_packs where user_id=actor and state='void'),
    'latestRunAt',(select max(at) from autocash_game_private.pit_router_runs where user_id=actor)
  ) where exists(select 1 from public.app_operators where user_id=actor)
$$;
revoke all on function public.rise_pit_journal_summary(uuid) from public,anon,authenticated;
grant execute on function public.rise_pit_journal_summary(uuid) to service_role;
select cron.schedule('rise-pit-pulse-prune','17 * * * *',$$delete from public.pit_change_pulse where changed_at < now()-interval '2 hours'$$);
notify pgrst,'reload schema';
commit;
