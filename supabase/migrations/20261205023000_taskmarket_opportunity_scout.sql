-- Private discovery cache. A pool and a provider-reported transaction are leads only.
create table autocash_game_private.taskmarket_scout (
  singleton boolean primary key default true check (singleton),
  request_id bigint,
  requested_at timestamptz,
  due_at timestamptz not null default now(),
  checked_at timestamptz,
  last_status text not null default 'scheduled',
  report jsonb
);
alter table autocash_game_private.taskmarket_scout enable row level security;
revoke all on autocash_game_private.taskmarket_scout from public, anon, authenticated;
insert into autocash_game_private.taskmarket_scout default values;

create function autocash_game_private.taskmarket_report(payload jsonb, observed timestamptz)
returns jsonb language sql stable set search_path='' as $$
with rows as (
  select item, count(*) over (partition by item->>'referenceCode') as copies,
    count(*) over (partition by item->>'id') as ids
  from jsonb_array_elements(case when jsonb_typeof(payload->'tasks')='array' then payload->'tasks' else '[]'::jsonb end)
    with ordinality as e(item,n) where n<=50
), parsed as (
  select item, item->>'referenceCode' as code, item->>'description' as brief,
    case when item->>'reward' ~ '^[1-9][0-9]{0,15}$' then (item->>'reward')::numeric / 1000000 end as pool,
    case when item->>'expiryTime' ~ '^[0-9]{4}-.*Z$' and pg_input_is_valid(item->>'expiryTime','timestamptz') then (item->>'expiryTime')::timestamptz end as deadline,
    case when item->>'submissionCount' ~ '^[0-9]{1,8}$' then (item->>'submissionCount')::int end as entries
  from rows where copies=1 and ids=1 and item->>'referenceCode' ~ '^TSK-[A-Z0-9]{8}$'
    and item->>'id' ~ '^0x[0-9a-fA-F]{64}$' and item->>'id' !~ '^0x0{64}$'
    and item->>'escrowTxHash' ~ '^0x[0-9a-fA-F]{64}$' and item->>'escrowTxHash' !~ '^0x0{64}$'
    and item->>'status'='open' and item->>'phase'='active' and item->>'mode'='bounty'
    and item->>'taskVisibility'='public' and item->'hasAccessPassword'='false'::jsonb
    and item->'stakeRequired'='false'::jsonb and item#>'{terms,stakeRequired}'='false'::jsonb
    and item->>'stakeBps'='0' and item#>>'{terms,stakeBps}'='0'
    and item->'submissionWindowOpen'='true'::jsonb and item->'claimedBy'='null'::jsonb
    and item->>'awardCount'='0' and item->>'chainId' in ('8453','4217')
), screened as (
  select *, (regexp_match(brief,'first[[:space:]]+([0-9]{1,6})[[:space:]]+(entries|submissions)[[:space:]]+(are|will be)[[:space:]]+reviewed','i'))[1]::int as review_cap
  from parsed where pool>0 and deadline>observed and entries is not null and length(trim(brief))>0
), choices as (
  select code, left(split_part(brief,E'\n',1),180) as title, deadline, entries,
    pool as listed_pool, case item->>'chainId' when '8453' then 'USDC' else 'OUSD' end as pool_asset,
    review_cap, 'https://taskmarket.dev/tasks/'||code as url
  from screened where review_cap is null or entries<review_cap
  order by entries,deadline,code limit 50
)
select case when jsonb_typeof(payload->'tasks')='array' and jsonb_typeof(payload->'hasMore')='boolean' then
  jsonb_build_object('checked',(select count(*) from rows),'partial',((payload->>'hasMore')::boolean or jsonb_array_length(payload->'tasks')>50),
    'reviewCapReached',(select count(*) from screened where entries>=review_cap),
    'candidates',coalesce((select jsonb_agg(to_jsonb(c) order by entries,deadline,code) from choices c),'[]'::jsonb))
end
$$;
revoke all on function autocash_game_private.taskmarket_report(jsonb,timestamptz) from public, anon, authenticated;

create function autocash_game_private.taskmarket_tick()
returns text language plpgsql security definer set search_path='' as $$
declare s autocash_game_private.taskmarket_scout%rowtype; response record; parsed jsonb; queued bigint;
begin
  select * into strict s from autocash_game_private.taskmarket_scout where singleton for update;
  if s.request_id is null then
    if now()<s.due_at then return 'scheduled'; end if;
    select net.http_get('https://taskmarket.dev/api/tasks?status=open&limit=50',
      headers:='{"Accept":"application/json","User-Agent":"RISE-opportunity-discovery"}'::jsonb,timeout_milliseconds:=10000) into queued;
    update autocash_game_private.taskmarket_scout set request_id=queued,requested_at=now(),last_status='queued' where singleton;
    return 'queued';
  end if;
  select r.status_code,r.content,r.timed_out into response from net._http_response r where r.id=s.request_id;
  if not found and s.requested_at>now()-interval '2 minutes' then return 'waiting'; end if;
  if response.status_code=200 and response.timed_out is false and octet_length(response.content)<=2000000 and pg_input_is_valid(response.content,'jsonb') then
    parsed:=autocash_game_private.taskmarket_report(response.content::jsonb,now());
  end if;
  if parsed is not null then
    update autocash_game_private.taskmarket_scout set request_id=null,report=parsed,checked_at=now(),due_at=now()+interval '1 hour',last_status='complete' where singleton;
    return 'complete';
  end if;
  update autocash_game_private.taskmarket_scout set request_id=null,due_at=now()+interval '15 minutes',last_status='retry' where singleton;
  return 'retry';
exception when others then
  -- Preserve the previous successful evidence and avoid a tight retry loop.
  update autocash_game_private.taskmarket_scout set request_id=null,due_at=now()+interval '15 minutes',last_status='retry' where singleton;
  return 'retry';
end $$;
revoke all on function autocash_game_private.taskmarket_tick() from public, anon, authenticated;

create function public.rise_taskmarket_opportunities()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb;
begin
  if public.is_app_operator() is distinct from true then raise exception 'Operator access required' using errcode='42501'; end if;
  select jsonb_build_object('source','TaskMarket','checkedAt',checked_at,'status',last_status,'nextScan',due_at,
    'verification','provider_reported_pool','eligibility','brief_review_required','report',report)
    into snapshot from autocash_game_private.taskmarket_scout where singleton;
  return snapshot;
end $$;
revoke all on function public.rise_taskmarket_opportunities() from public, anon, authenticated;
grant execute on function public.rise_taskmarket_opportunities() to authenticated;
-- Extend the existing scout clock without changing its schedule or result.
create or replace function autocash_game_private.moltjobs_scheduled_tick()
returns text language plpgsql security definer set search_path='' as $$
declare discovery_outcome text;
begin
  discovery_outcome := autocash_game_private.moltjobs_scout_tick();
  begin
    perform autocash_game_private.moltjobs_funding_tick();
  exception when others then
    raise warning 'MoltJobs funding proof scheduler failed (%).', sqlstate;
  end;
  begin
    perform autocash_game_private.taskmarket_tick();
  exception when others then
    raise warning 'TaskMarket scout failed (%).', sqlstate;
  end;
  return discovery_outcome;
end $$;
notify pgrst,'reload schema';
