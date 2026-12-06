begin;
create table autocash_game_private.console_lanes(
  lane text primary key check(lane in ('intake','settlement','queue','payouts')),
  held boolean not null default false, changed_at timestamptz not null default now()
);
insert into autocash_game_private.console_lanes(lane) values('intake'),('settlement'),('queue'),('payouts');
create table autocash_game_private.console_audit(
  id bigint generated always as identity primary key, actor uuid not null, action text not null,
  detail jsonb not null, at timestamptz not null default clock_timestamp()
);
create table autocash_game_private.console_agent_limits(
  agent uuid primary key references autocash_game_private.pit_radio_devices(id),
  daily_atomic bigint not null check(daily_atomic>=0), endpoints text[] not null
);
revoke all on autocash_game_private.console_lanes,autocash_game_private.console_audit,autocash_game_private.console_agent_limits from public,anon,authenticated;
create function autocash_game_private.console_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare lane_name text:=tg_argv[0]; lim autocash_game_private.console_agent_limits%rowtype; spent numeric;
begin
  if lane_name='job_update' then
    lane_name:=case when new.state in ('verified','failed') then 'settlement' else 'queue' end;
  end if;
  if (select held from autocash_game_private.console_lanes where lane=lane_name for share) is distinct from false then
    raise exception 'Pit Lane stop engaged: %',lane_name;
  end if;
  if tg_argv[1]='limits' then
    select * into lim from autocash_game_private.console_agent_limits where agent=new.buyer_id for update;
    if found then
      if not ('reconcile'=any(lim.endpoints)) then raise exception 'endpoint_not_allowed'; end if;
      select coalesce(sum(price_minor),0) into spent from autocash_game_private.pit_radio_jobs where buyer_id=new.buyer_id and created_at>now()-interval '24 hours';
      if spent+new.price_minor>lim.daily_atomic then raise exception 'over_spend_cap'; end if;
    end if;
    if exists(select 1 from autocash_game_private.console_agent_limits where agent=new.seller_id and not ('reconcile'=any(endpoints))) then raise exception 'endpoint_not_allowed'; end if;
  end if;
  return new;
end $$;
revoke all on function autocash_game_private.console_guard() from public,anon,authenticated;
create trigger console_router_stop before insert on autocash_game_private.pit_router_runs for each row execute function autocash_game_private.console_guard('intake');
create trigger console_job_stop before insert on autocash_game_private.pit_radio_jobs for each row execute function autocash_game_private.console_guard('intake','limits');
create trigger console_queue_stop before update of state on autocash_game_private.pit_radio_jobs for each row execute function autocash_game_private.console_guard('job_update');
create trigger console_payout_stop before insert on autocash_game_private.sweeps for each row execute function autocash_game_private.console_guard('payouts');
create trigger console_merchant_stop before insert on autocash_game_private.agent_merchant_receipts for each row execute function autocash_game_private.console_guard('settlement');

create table public.rise_console_events(
  seq bigint generated always as identity primary key, owner_id uuid not null,
  at timestamptz not null default clock_timestamp(), job jsonb not null
);
create index rise_console_owner_seq on public.rise_console_events(owner_id,seq desc);
alter table public.rise_console_events enable row level security;
revoke all on public.rise_console_events from public,anon,authenticated;
grant select on public.rise_console_events to authenticated;
create policy console_own_events on public.rise_console_events for select to authenticated
  using (owner_id=(select auth.uid()) and (select public.is_app_operator()));
alter publication supabase_realtime add table public.rise_console_events;

create function autocash_game_private.console_job(j autocash_game_private.pit_radio_jobs) returns jsonb
language plpgsql stable set search_path='' as $$
declare stage text; expected jsonb; honored jsonb;
begin
  stage:=case j.state when 'proposed' then 'requested' when 'queued' then 'requested' when 'leased' then 'executing' when 'delivered' then 'executing' else j.state end;
  if j.retained is not null then
    expected:=autocash_game_private.pit_radio_report(j.terms->'input');
    select coalesce(jsonb_agg(c),'[]') into honored from jsonb_array_elements_text(j.terms->'constraints') c
      where (c='exact_reconciliation' and expected=j.result)
      or (c='all_ids' and expected->'entries'=j.result->'entries' and expected->'expectedCount'=j.result->'expectedCount' and expected->'actualCount'=j.result->'actualCount')
      or (c='fixed_amount' and expected->'actualMinusExpectedMinor'=j.result->'actualMinusExpectedMinor');
  end if;
  return jsonb_build_object('id',j.id,'state',stage,'stage',j.state,'sellerAgentId',j.seller_id,'buyerId',j.buyer_id,'endpoint','reconcile','amountAtomic',j.price_minor,
    'constraintsIn',j.terms->'constraints','constraintsHonored',honored,'verifierVerdict',case when j.retained is not null then case when j.state='verified' then 'PASS' when j.state='failed' then 'FAIL' end end,
    'predicate',case when j.retained is not null then 'Exact reconciliation and all negotiated constraints' end,
    'executionHash',case when j.result is not null then autocash_game_private.pit_radio_hash(j.result) end,'createdAt',j.created_at);
end $$;
create function autocash_game_private.console_emit() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.rise_console_events(owner_id,job) values(new.owner_id,autocash_game_private.console_job(new));
  return new;
end $$;
revoke all on function autocash_game_private.console_emit(),autocash_game_private.console_job(autocash_game_private.pit_radio_jobs) from public,anon,authenticated;
create trigger console_job_event after insert or update of state on autocash_game_private.pit_radio_jobs for each row execute function autocash_game_private.console_emit();
insert into public.rise_console_events(owner_id,at,job)
 select j.owner_id,coalesce(j.finished_at,j.created_at),autocash_game_private.console_job(j) from autocash_game_private.pit_radio_jobs j order by j.created_at;

-- Journal authenticated commercial rejections alongside committed state changes.
alter function public.rise_pit_operations(text,uuid,jsonb) set schema autocash_game_private;
create function public.rise_pit_operations(a text,actor uuid,x jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare response jsonb; own uuid; reason text;
begin
  begin
    response:=autocash_game_private.rise_pit_operations(a,actor,x);
  exception when raise_exception then
    if a<>'propose' then raise; end if;
    if sqlerrm not in ('over_spend_cap','endpoint_not_allowed','Router paused','Paid job intake requires wallet controls','Pit Lane stop engaged: intake') then raise; end if;
    response:=jsonb_build_object('status',409,'error',sqlerrm);
  end;
  if a='propose' and response ? 'error' then
    select owner_id into own from autocash_game_private.pit_radio_devices where id=actor and not paused;
    if own is not null then
      reason:=case when response->>'error'='over_spend_cap' then 'over_spend_cap'
        when response->>'error' like '%wallet controls%' then 'wallet_controls_unavailable'
        when response->>'error' ilike '%capacity%' then 'E_CAP'
        else response->>'error' end;
      insert into public.rise_console_events(owner_id,job) values(own,jsonb_build_object(
        'id',coalesce(left(nullif(x->>'key',''),80),gen_random_uuid()::text),'sellerAgentId',left(x->>'sellerId',80),
        'buyerId',actor,'endpoint','reconcile','state','rejected','rejectCode',reason,'createdAt',clock_timestamp()));
      response:=response||jsonb_build_object('reject',reason);
    end if;
  end if;
  return response;
end $$;
revoke all on function public.rise_pit_operations(text,uuid,jsonb),autocash_game_private.rise_pit_operations(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.rise_pit_operations(text,uuid,jsonb) to service_role;

create function public.rise_console_control(action text, args jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare op uuid:=auth.uid(); target text:=args->>'lane'; result jsonb; identity_id uuid; device_role text;
begin
  if public.is_app_operator() is distinct from true or op is null then raise exception 'Operator required' using errcode='42501'; end if;
  if action in ('pause','resume') then
    if target not in ('all','intake','settlement','queue','payouts') or target is null then raise exception 'Invalid lane'; end if;
    perform 1 from autocash_game_private.console_lanes order by lane for update;
    update autocash_game_private.console_lanes set held=action='pause',changed_at=clock_timestamp() where target='all' or lane=target;
  elsif action='register' then
    identity_id:=(args->>'id')::uuid;
    if not exists(select 1 from auth.users where id=identity_id) then raise exception 'Existing agent principal required'; end if;
    device_role:=case args->>'role' when 'router' then 'seller' when 'settler' then 'settlement' when 'scout' then 'scout' when 'verifier' then 'verifier' end;
    if device_role is null or jsonb_typeof(args->'allowlist') is distinct from 'array' or exists(select 1 from jsonb_array_elements_text(args->'allowlist') s where s<>'reconcile') then raise exception 'Invalid role or endpoint'; end if;
    if (args->>'cap') !~ '^[0-9]{1,15}$' or args->>'cap' is null then raise exception 'Cap in atomic USDC required'; end if;
    result:=public.rise_pit_operations('assign',op,jsonb_build_object('userId',identity_id,'label',args->>'name','role',device_role,'maxQuoteMinor',0));
    if result ? 'error' then raise exception '%',result->>'error'; end if;
    insert into autocash_game_private.console_agent_limits values(identity_id,(args->>'cap')::bigint,array(select jsonb_array_elements_text(args->'allowlist')));
  elsif action='request_policy' then
    if coalesce(args->>'field','') not in ('fee_bps','table_limit','spend_cap') or coalesce(args->>'value','') !~ '^[0-9]{1,15}$' then raise exception 'Invalid policy request'; end if;
    if args->>'field'='fee_bps' and (args->>'value')::bigint>10000 then raise exception 'Invalid fee'; end if;
    if (args->'override') is distinct from 'true'::jsonb then raise exception 'Unverified reserve or cost. Explicit draft override required'; end if;
    -- Non-executing proposal. Financial enforcement is immutable until a wallet is bound.
    args:=args||jsonb_build_object('effect','draft_only','gate','wallet_controls_unavailable');
  elsif action in ('pause_agent','resume_agent','read_alert') then
    result:=public.rise_pit_operations(case action when 'pause_agent' then 'pause' when 'resume_agent' then 'resume' else 'ack_alert' end,op,args);
    if result ? 'error' then raise exception '%',result->>'error'; end if;
  else raise exception 'Unknown control'; end if;
  insert into autocash_game_private.console_audit(actor,action,detail) values(op,action,args);
  return jsonb_build_object('recorded',true);
end $$;
create function public.rise_console_snapshot() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare op uuid:=auth.uid(); legacy boolean;
begin
  if public.is_app_operator() is distinct from true or op is null then raise exception 'Operator required' using errcode='42501'; end if;
  select stopped into legacy from autocash_game_private.pit_agent_control where singleton;
  return jsonb_build_object(
    'ownerWallet',(select primary_evm from autocash_game_private.wallet_settings where singleton),
    'lanes',(select jsonb_object_agg(lane,jsonb_build_object('held',held,'changedAt',changed_at,'state',
      case when lane in ('settlement','payouts') then 'unknown' when legacy is null then 'unknown' when legacy or held then 'paused' else 'running' end)) from autocash_game_private.console_lanes),
    'agents',(select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.label,'role',d.role,'paused',d.paused,'capAtomic',l.daily_atomic,'allowlist',l.endpoints,
      'lastSeenAt',(select max(created_at) from autocash_game_private.pit_radio_messages where speaker=d.id and owner_id=op),
      'spendAtomic',(select coalesce(sum(price_minor),0) from autocash_game_private.pit_radio_jobs where buyer_id=d.id and created_at>now()-interval '24 hours'),
      'executing',exists(select 1 from autocash_game_private.pit_radio_jobs where seller_id=d.id and state='leased')) order by d.label,d.id),'[]')
      from autocash_game_private.pit_radio_devices d left join autocash_game_private.console_agent_limits l on l.agent=d.id where d.owner_id=op),
    'alerts',(select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc),'[]') from autocash_game_private.pit_radio_alerts a where owner_id=op),
    'recordedJobs',(select count(*) from autocash_game_private.pit_radio_jobs where owner_id=op),
    'asOf',now());
end $$;
revoke all on function public.rise_console_control(text,jsonb),public.rise_console_snapshot() from public,anon;
grant execute on function public.rise_console_control(text,jsonb),public.rise_console_snapshot() to authenticated;
notify pgrst,'reload schema';
commit;
