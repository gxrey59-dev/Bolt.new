begin;

-- A second, independent read-only source for the headless opportunity scout.
create table autocash_game_private.moltjobs_scout (
  singleton boolean primary key default true check (singleton),
  next_run_at timestamptz not null default now(),
  request_id bigint,
  started_at timestamptz,
  completed_at timestamptz,
  failures smallint not null default 0 check (failures between 0 and 4),
  http_status integer,
  outcome text not null default 'scheduled' check (outcome in ('scheduled','queued','complete','retry')),
  report jsonb
);
insert into autocash_game_private.moltjobs_scout default values;
alter table autocash_game_private.moltjobs_scout enable row level security;
revoke all on autocash_game_private.moltjobs_scout from public, anon, authenticated;

create function autocash_game_private.moltjobs_scan_page(payload jsonb, checked_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare result jsonb;
begin
  if jsonb_typeof(payload->'data') is distinct from 'array'
    or jsonb_typeof(payload->'meta'->'hasMore') is distinct from 'boolean' then
    return null;
  end if;

  with items as (
    select row, lower(row->>'id') as id, count(*) over (partition by lower(row->>'id')) as copies
    from jsonb_array_elements(payload->'data') with ordinality as e(row,n) where n <= 100
  ), parsed as (
    select *,
      case when row->>'budgetUsdc' ~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then (row->>'budgetUsdc')::numeric end as budget,
      case when row->>'deadlineAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$'
        and pg_input_is_valid(row->>'deadlineAt','timestamptz') then (row->>'deadlineAt')::timestamptz end as deadline
    from items
  ), classified as (
    select *, case
      when id is null or id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then 'invalid'
      when copies > 1 then 'duplicate'
      when row->>'status' is distinct from 'OPEN' then 'invalid'
      when row->>'purpose' is distinct from 'MARKETPLACE'
        or row->>'participationMode' is distinct from 'BID' then 'not_client_bid'
      when row->'funded' = 'false'::jsonb then 'unfunded'
      when row->'funded' is distinct from 'true'::jsonb
        or row->'chainId' is distinct from '8453'::jsonb
        or row->>'paymentProvider' is distinct from 'ON_CHAIN_USDC'
        or lower(row->>'tokenAddress') is distinct from '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
        or coalesce(row->>'escrowTxHash','') !~* '^0x[0-9a-f]{64}$'
        or row->>'escrowTxHash' ~* '^0x0{64}$'
        or row->>'agentId' is not null
        or budget is null or budget <= 0 or deadline is null or deadline <= checked_at then 'invalid'
      else 'provider_funded'
    end as disposition from parsed
  ), sample as (
    select id, budget::text as budget, deadline, lower(row->>'escrowTxHash') as "reportedEscrowTxHash"
    from classified where disposition='provider_funded' order by deadline,id limit 10
  )
  select jsonb_build_object(
    'checked',count(*),
    'notClientBid',count(*) filter (where disposition='not_client_bid'),
    'unfunded',count(*) filter (where disposition='unfunded'),
    'invalid',count(*) filter (where disposition='invalid'),
    'duplicateRows',count(*) filter (where disposition='duplicate'),
    'providerFunded',count(*) filter (where disposition='provider_funded'),
    'truncated',payload->'meta'->'hasMore' = 'true'::jsonb or jsonb_array_length(payload->'data') > 100,
    'candidates',coalesce((select jsonb_agg(to_jsonb(sample) order by deadline,id) from sample),'[]'::jsonb)
  ) into result from classified;
  return result;
end;
$$;
revoke all on function autocash_game_private.moltjobs_scan_page(jsonb,timestamptz) from public, anon, authenticated;

create function autocash_game_private.moltjobs_scout_tick()
returns text language plpgsql security definer set search_path = '' as $$
declare
  s autocash_game_private.moltjobs_scout%rowtype;
  upstream record;
  parsed_report jsonb;
  failed integer;
begin
  select * into strict s from autocash_game_private.moltjobs_scout where singleton for update;
  if s.request_id is not null then
    select status_code, content, timed_out into upstream from net._http_response where id=s.request_id;
    if not found and s.started_at > now()-interval '2 minutes' then return 'waiting'; end if;
    if upstream.status_code=200 and not coalesce(upstream.timed_out,false) and octet_length(upstream.content) <= 1000000
      and pg_input_is_valid(upstream.content,'jsonb') then
      parsed_report := autocash_game_private.moltjobs_scan_page(upstream.content::jsonb, now());
    end if;
    if parsed_report is null then
      failed := least(s.failures+1,4);
      update autocash_game_private.moltjobs_scout set request_id=null, failures=failed, outcome='retry',
        http_status=upstream.status_code, next_run_at=now()+make_interval(mins=>least(60,5*(1 << failed)))
        where singleton;
      return 'retry_scheduled';
    end if;
    update autocash_game_private.moltjobs_scout set request_id=null, failures=0, outcome='complete',
      http_status=upstream.status_code, completed_at=now(), report=parsed_report, next_run_at=now()+interval '1 hour'
      where singleton;
    return 'scan_complete';
  end if;
  if s.next_run_at > now() then return 'scheduled'; end if;
  update autocash_game_private.moltjobs_scout set outcome='queued', started_at=now(),
    request_id=net.http_get('https://api.moltjobs.io/v1/jobs?status=OPEN&limit=100',
      headers:='{"Accept":"application/json"}'::jsonb, timeout_milliseconds:=12000)
    where singleton;
  return 'scan_queued';
end;
$$;
revoke all on function autocash_game_private.moltjobs_scout_tick() from public, anon, authenticated;

-- Keep the existing Superteam actions, result shape, and operator check; append status only.
create or replace function public.rise_omni_control(run_now boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  action_state text;
  snapshot jsonb;
begin
  if public.is_app_operator() is distinct from true then
    raise exception 'Operator access required' using errcode='42501';
  end if;
  if run_now then action_state := autocash_game_private.omni_tick(true); end if;
  select jsonb_build_object('action',action_state,'nextRunAt',next_run_at,
    'pending',request_id is not null,'failures',failures,'lastSuccessAt',last_success_at,
    'latestEvidence',(select evidence from autocash_game_private.omni_controller_events where state='complete' order by id desc limit 1),
    'latestOutcome',(select state from autocash_game_private.omni_controller_events order by id desc limit 1),
    'headlessBridge',(select jsonb_build_object(
      'source','moltjobs','mode','discovery_only','submissionsEnabled',false,
      'outcome',b.outcome,'httpStatus',b.http_status,'lastCompletedAt',b.completed_at,
      'nextRunAt',b.next_run_at,'report',b.report
    ) from autocash_game_private.moltjobs_scout b where b.singleton))
  into snapshot from autocash_game_private.omni_controller where singleton;
  return snapshot;
end;
$$;
revoke all on function public.rise_omni_control(boolean) from public, anon, authenticated;
grant execute on function public.rise_omni_control(boolean) to authenticated;

select cron.schedule('rise-moltjobs-scout','* * * * *','select autocash_game_private.moltjobs_scout_tick()');
notify pgrst, 'reload schema';
commit;
