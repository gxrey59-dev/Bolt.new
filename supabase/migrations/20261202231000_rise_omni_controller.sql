begin;

create table autocash_game_private.omni_controller (
  singleton boolean primary key default true check (singleton),
  next_run_at timestamptz not null default now(),
  started_at timestamptz,
  request_id bigint,
  failures smallint not null default 0 check(failures between 0 and 5),
  last_success_at timestamptz
);
insert into autocash_game_private.omni_controller default values;

create table autocash_game_private.omni_controller_events (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default clock_timestamp(),
  state text not null check (state in ('queued','complete','retry')),
  evidence jsonb not null default '{}'::jsonb
);
alter table autocash_game_private.omni_controller enable row level security;
alter table autocash_game_private.omni_controller_events enable row level security;
revoke all on autocash_game_private.omni_controller, autocash_game_private.omni_controller_events from public, anon, authenticated;

create function autocash_game_private.omni_tick(request_early boolean default false)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  s autocash_game_private.omni_controller%rowtype;
  r record;
  body jsonb;
  listings jsonb;
  candidates jsonb;
  verified jsonb;
  same_count integer;
  fail_count integer;
begin
  select * into strict s from autocash_game_private.omni_controller where singleton for update;
  if s.request_id is not null then
    select status_code, content, timed_out into r from net._http_response where id = s.request_id;
    if not found and s.started_at > now() - interval '2 minutes' then
      return 'waiting_for_provider';
    end if;
    if r.status_code = 200 and not coalesce(r.timed_out, false) and pg_input_is_valid(r.content, 'jsonb') then
      body := r.content::jsonb;
      listings := case when jsonb_typeof(body)='array' then body
        when jsonb_typeof(body->'listings')='array' then body->'listings'
        when jsonb_typeof(body->'data')='array' then body->'data' end;
    end if;
    if listings is null then
      fail_count := least(s.failures + 1, 5);
      update autocash_game_private.omni_controller
        set request_id=null, failures=fail_count, next_run_at=now()+make_interval(mins=>least(30, (1 << fail_count)))
        where singleton;
      insert into autocash_game_private.omni_controller_events(state,evidence)
        values('retry',jsonb_build_object('httpStatus',r.status_code,'attempt',fail_count));
      return 'retry_scheduled';
    end if;

    select count(*) into same_count from jsonb_array_elements(listings) with ordinality as e(row,n) where n <= 100;
    with rows as (
      select row from jsonb_array_elements(listings) with ordinality as e(row,n) where n <= 100
    ), parsed as (
      select row->>'slug' as slug, left(row->>'title',110) as title, left(row->>'token',12) as token,
        case when pg_input_is_valid(row->>'deadline','timestamptz') then (row->>'deadline')::timestamptz end as deadline,
        case when (row->>'rewardAmount') ~ '^[0-9]{1,15}(\.[0-9]{1,12})?$' then (row->>'rewardAmount')::numeric end as reward
      from rows
      where row->>'slug' ~ '^[a-z0-9][a-z0-9-]{1,100}$'
        and row->>'agentAccess' in ('AGENT_ALLOWED','AGENT_ONLY') and row->>'status'='OPEN'
        and row->'isWinnersAnnounced'='false'::jsonb
    ), picked as (
      select distinct on(slug) slug,title,token,deadline,reward from parsed
      where deadline > now() and deadline < 'infinity'::timestamptz and reward > 0 and nullif(title,'') is not null and nullif(token,'') is not null
      order by slug,deadline
    ), soonest as (
      select * from picked order by deadline,slug limit 10
    )
    select coalesce(jsonb_agg(to_jsonb(soonest) order by deadline,slug),'[]'::jsonb) into candidates from soonest;
    verified := public.autocash_game_ledger_v1('summary','{}');
    update autocash_game_private.omni_controller set request_id=null, failures=0,
      last_success_at=now(), next_run_at=now()+interval '60 minutes' where singleton;
    insert into autocash_game_private.omni_controller_events(state,evidence)
      values('complete',jsonb_build_object('listingsChecked',same_count,'reviewCandidates',candidates,'orderLedger',verified));
    return 'scan_complete';
  end if;

  if s.next_run_at > now() and (not request_early or s.failures > 0 or s.started_at > now()-interval '5 minutes') then
    return 'scheduled';
  end if;
  update autocash_game_private.omni_controller set
    started_at=now(),
    request_id=net.http_get('https://superteam.fun/api/listings?take=100',
      headers:='{"Accept":"application/json"}'::jsonb, timeout_milliseconds:=12000)
    where singleton;
  insert into autocash_game_private.omni_controller_events(state) values('queued');
  return 'scan_queued';
end
$$;
revoke all on function autocash_game_private.omni_tick(boolean) from public, anon, authenticated;

create function public.rise_omni_control(run_now boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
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
    'latestOutcome',(select state from autocash_game_private.omni_controller_events order by id desc limit 1))
  into snapshot from autocash_game_private.omni_controller where singleton;
  return snapshot;
end;
$$;
revoke all on function public.rise_omni_control(boolean) from public, anon, authenticated;
grant execute on function public.rise_omni_control(boolean) to authenticated;
select cron.schedule('rise-omni-controller','* * * * *','select autocash_game_private.omni_tick(false)');
notify pgrst, 'reload schema';
commit;
