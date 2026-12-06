begin;

create table autocash_game_private.god_mode (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null,
  revision bigint not null default 0,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
-- Installing the controls preserves the existing live engine's entry permission.
insert into autocash_game_private.god_mode(enabled)
values (exists(select 1 from public.strategy_config where id=1 and paper_mode=false and kill_switch=false));
alter table autocash_game_private.god_mode enable row level security;
revoke all on autocash_game_private.god_mode from public, anon, authenticated;

create function public.rise_god_mode(p_action text default 'status', p_revision bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctl autocash_game_private.god_mode%rowtype; cfg public.strategy_config%rowtype; scheduled boolean;
begin
  if public.is_app_operator() is distinct from true then raise exception 'Operator access required' using errcode='42501'; end if;
  if p_action is null or p_action not in ('status','start','stop') then raise exception 'Unknown trading action'; end if;
  if p_action='status' then
    select * into strict ctl from autocash_game_private.god_mode where singleton;
  else
    select * into strict ctl from autocash_game_private.god_mode where singleton for update;
  end if;
  select * into strict cfg from public.strategy_config where id=1;
  select exists(select 1 from cron.job where jobname='binance-feed-scan' and active) into scheduled;
  if p_action<>'status' then
    if p_revision is distinct from ctl.revision then raise exception 'Trading controls changed. Refresh before retrying.'; end if;
    if p_action='start' and (cfg.paper_mode is distinct from false or cfg.kill_switch is distinct from false or not scheduled
      or coalesce(cfg.max_position_pct,0) not between 0.000001 and 100
      or coalesce(cfg.max_daily_loss_pct,0) not between 0.000001 and 100) then
      raise exception 'Live mode, active scanner, cleared kill switch and configured limits are required.';
    end if;
    if ctl.enabled is distinct from (p_action='start') then
      update autocash_game_private.god_mode set enabled=(p_action='start'),revision=revision+1,
        changed_by=auth.uid(),changed_at=clock_timestamp() where singleton returning * into ctl;
    end if;
  end if;
  return jsonb_build_object('enabled',ctl.enabled,'revision',ctl.revision,'live',cfg.paper_mode=false,
    'halted',cfg.kill_switch,'scheduled',scheduled,'maxPositionPct',cfg.max_position_pct,'maxDailyLossPct',cfg.max_daily_loss_pct);
end $$;
revoke all on function public.rise_god_mode(text,bigint) from public,anon,authenticated;
grant execute on function public.rise_god_mode(text,bigint) to authenticated;

-- Entry claims and Stop serialize on the same row. Already claimed orders can finish.
create function autocash_game_private.guard_live_entry() returns trigger
language plpgsql security definer set search_path='' as $$
declare permitted boolean;
begin
  select enabled into permitted from autocash_game_private.god_mode where singleton for share;
  if permitted is distinct from true then raise exception 'God Mode is stopped'; end if;
  if not exists(select 1 from public.strategy_config where id=1 and paper_mode=false and kill_switch=false
      and max_position_pct>0 and max_position_pct<=100 and max_daily_loss_pct>0 and max_daily_loss_pct<=100) then
    raise exception 'Live entry blocked by trading configuration';
  end if;
  return new;
end $$;
revoke all on function autocash_game_private.guard_live_entry() from public,anon,authenticated;
create trigger god_mode_entry before insert on public.live_entry_attempts
for each row execute function autocash_game_private.guard_live_entry();

create function public.rise_live_entry_permission() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select enabled from autocash_game_private.god_mode where singleton),false)
$$;
revoke all on function public.rise_live_entry_permission() from public,anon,authenticated;
grant execute on function public.rise_live_entry_permission() to service_role;
notify pgrst,'reload schema';
commit;
