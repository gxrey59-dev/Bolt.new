begin;

-- Keep the existing singleton lock and cooldown across scheduled and operator ticks.
-- Only the read-only provider transport and optional ledger snapshot are isolated.
create or replace function autocash_game_private.omni_tick(request_early boolean default false)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  s autocash_game_private.omni_controller%rowtype;
  request bigint;
  http_status integer;
  content_text text;
  timed_out boolean;
  failure_stage text;
  transport_code text;
  body jsonb;
  listings jsonb;
  candidates jsonb;
  human_candidates jsonb;
  verified jsonb;
  same_count integer;
  fail_count integer;
begin
  select * into strict s from autocash_game_private.omni_controller where singleton for update;
  if s.request_id is null then
    if s.next_run_at > now() and (not request_early or s.failures > 0 or s.started_at > now()-interval '5 minutes') then
      return 'scheduled';
    end if;
    begin
      request := net.http_get('https://superteam.fun/api/listings?take=100',
        headers:='{"Accept":"application/json"}'::jsonb, timeout_milliseconds:=12000);
    exception when others then
      transport_code := sqlstate;
    end;
    if request is not null then
      update autocash_game_private.omni_controller set started_at=now(), request_id=request where singleton;
      insert into autocash_game_private.omni_controller_events(state) values('queued');
      return 'scan_queued';
    end if;
    failure_stage := 'enqueue';
  else
    begin
      select h.status_code,h.content,h.timed_out into http_status,content_text,timed_out
        from net._http_response h where h.id=s.request_id;
      if not found and s.started_at > now()-interval '2 minutes' then
        return 'waiting_for_provider';
      end if;
    exception when others then
      -- Keep the pending request during its normal observation window.
      if s.started_at > now()-interval '2 minutes' then return 'waiting_for_provider'; end if;
      transport_code := sqlstate;
    end;
    if http_status=200 and not coalesce(timed_out,false) and pg_input_is_valid(content_text,'jsonb') then
      body := content_text::jsonb;
      listings := case when jsonb_typeof(body)='array' then body
        when jsonb_typeof(body->'listings')='array' then body->'listings'
        when jsonb_typeof(body->'data')='array' then body->'data' end;
    end if;
    if listings is null then failure_stage := 'response'; end if;
  end if;

  if failure_stage is not null then
    fail_count := least(s.failures+1,5);
    update autocash_game_private.omni_controller set request_id=null, failures=fail_count,
      next_run_at=now()+make_interval(mins=>least(30,1 << fail_count)) where singleton;
    insert into autocash_game_private.omni_controller_events(state,evidence) values
      ('retry',jsonb_build_object('stage',failure_stage,'httpStatus',http_status,'attempt',fail_count,'sqlState',transport_code));
    return 'retry_scheduled';
  end if;

  select count(*) into same_count from jsonb_array_elements(listings) with ordinality as e(row,n) where n <= 100;
  with rows as (
    select row from jsonb_array_elements(listings) with ordinality as e(row,n) where n <= 100
  ), parsed as (
    select row->>'agentAccess' as access, row->>'slug' as slug, left(row->>'title',110) as title, left(row->>'token',12) as token,
      case when pg_input_is_valid(row->>'deadline','timestamptz') then (row->>'deadline')::timestamptz end as deadline,
      case when (row->>'rewardAmount') ~ '^[0-9]{1,15}(\.[0-9]{1,12})?$' then (row->>'rewardAmount')::numeric end as reward
    from rows
    where row->>'slug' ~ '^[a-z0-9][a-z0-9-]{1,100}$'
      and row->>'agentAccess' in ('AGENT_ALLOWED','AGENT_ONLY','HUMAN_ONLY')
      and row->'isPro' is distinct from 'true'::jsonb and row->>'status'='OPEN'
      and row->'isWinnersAnnounced'='false'::jsonb
  ), picked as (
    select distinct on(slug) slug,title,token,deadline,reward,access from parsed
    where deadline > now() and deadline < 'infinity'::timestamptz and reward > 0 and nullif(title,'') is not null and nullif(token,'') is not null
    order by slug,(access = 'HUMAN_ONLY') desc,deadline
  ), agents as (
    select slug,title,token,deadline,reward from picked where access in ('AGENT_ALLOWED','AGENT_ONLY')
    order by deadline,slug limit 10
  ), humans as (
    select slug,title,token,deadline,reward from picked where access = 'HUMAN_ONLY'
    order by deadline,slug limit 10
  )
  select
    coalesce((select jsonb_agg(to_jsonb(agents) order by deadline,slug) from agents),'[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(humans) order by deadline,slug) from humans),'[]'::jsonb)
  into candidates,human_candidates;

  -- A paid-work listing is independently useful if the order ledger is offline.
  begin
    verified := public.autocash_game_ledger_v1('summary','{}');
    if jsonb_typeof(verified->'verifiedOrdersCount') is distinct from 'number'
      or jsonb_typeof(verified->'verifiedOrdersRevenueUsd') is distinct from 'number'
      or (verified->>'verifiedOrdersCount') !~ '^[0-9]+$'
      or (verified->>'verifiedOrdersRevenueUsd')::numeric < 0 then
      verified := null;
    end if;
  exception when others then
    verified := null;
  end;
  update autocash_game_private.omni_controller set request_id=null, failures=0,
    last_success_at=now(), next_run_at=now()+interval '60 minutes' where singleton;
  insert into autocash_game_private.omni_controller_events(state,evidence) values
    ('complete',jsonb_build_object('listingsChecked',same_count,'reviewCandidates',candidates,
      'humanReviewCandidates',human_candidates,'orderLedger',verified,
      'orderLedgerStatus',case when verified is null then 'unavailable' else 'available' end));
  return 'scan_complete';
end
$$;

commit;
