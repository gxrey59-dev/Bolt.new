begin;

-- A completed discovery snapshot can create one bounded, private proof run.
-- Historical controls are separate and never enter the discovery result lane.
create table autocash_game_private.moltjobs_funding_runs (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('discovery','historical_control')),
  source_completed_at timestamptz,
  candidates jsonb not null check (jsonb_typeof(candidates)='array' and jsonb_array_length(candidates)<=3),
  outcome text not null check (outcome in ('queued','no_candidates','complete','failed')),
  request_id bigint unique,
  ticket_hash bytea unique,
  expires_at timestamptz,
  claimed_at timestamptz,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  http_status integer,
  report jsonb,
  check ((mode='discovery')=(source_completed_at is not null))
);
create unique index moltjobs_funding_discovery_once
  on autocash_game_private.moltjobs_funding_runs(source_completed_at) where mode='discovery';
create unique index moltjobs_funding_one_pending_per_lane
  on autocash_game_private.moltjobs_funding_runs(mode) where outcome='queued';
alter table autocash_game_private.moltjobs_funding_runs enable row level security;
revoke all on autocash_game_private.moltjobs_funding_runs from public, anon, authenticated, service_role;

create function autocash_game_private.moltjobs_queue_funding(
  p_mode text, p_source_completed_at timestamptz, p_candidates jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  job uuid;
  ticket uuid;
begin
  if jsonb_array_length(p_candidates)>0 then ticket := gen_random_uuid(); end if;
  insert into autocash_game_private.moltjobs_funding_runs
    (mode,source_completed_at,candidates,outcome,ticket_hash,expires_at,completed_at)
  values (p_mode,p_source_completed_at,p_candidates,
    case when ticket is null then 'no_candidates' else 'queued' end,
    extensions.digest(ticket::text,'sha256'),
    case when ticket is not null then now()+interval '2 minutes' end,
    case when ticket is null then now() end)
  on conflict do nothing returning id into job;
  if job is not null and ticket is not null then
    update autocash_game_private.moltjobs_funding_runs set request_id=net.http_post(
      url:='https://bydbweyercozwdxcbase.supabase.co/functions/v1/moltjobs-funding',
      body:=jsonb_build_object('ticket',ticket),
      headers:='{"Content-Type":"application/json"}'::jsonb,
      timeout_milliseconds:=60000)
    where id=job;
  end if;
  return job;
end;
$$;
revoke all on function autocash_game_private.moltjobs_queue_funding(text,timestamptz,jsonb)
  from public, anon, authenticated, service_role;

create function public.rise_moltjobs_claim_funding(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  -- Atomic even with duplicate HTTP deliveries. No credential leaves Postgres.
  update autocash_game_private.moltjobs_funding_runs r
    set claimed_at=clock_timestamp(), ticket_hash=null
    where ticket_hash=extensions.digest(p_ticket::text,'sha256')
      and outcome='queued' and request_id is not null and claimed_at is null
      and expires_at>clock_timestamp()
    returning jsonb_build_object('mode',r.mode,'candidates',r.candidates) into result;
  return result;
end;
$$;
revoke all on function public.rise_moltjobs_claim_funding(uuid) from public, anon, authenticated;
grant execute on function public.rise_moltjobs_claim_funding(uuid) to service_role;

create function autocash_game_private.moltjobs_validate_funding_reply(
  p_payload jsonb, p_candidates jsonb, p_mode text
) returns jsonb language plpgsql immutable set search_path='' as $$
declare
  entry jsonb;
  evidence jsonb;
  candidate jsonb;
  candidate_id text;
  seen text[] := '{}';
begin
  if jsonb_typeof(p_payload) is distinct from 'object'
     or jsonb_typeof(p_payload->'checks') is distinct from 'array' then return null; end if;
  if (select count(*) from jsonb_object_keys(p_payload))<>1
     or jsonb_array_length(p_payload->'checks')<>jsonb_array_length(p_candidates) then return null; end if;
  for entry in select value from jsonb_array_elements(p_payload->'checks') loop
    if jsonb_typeof(entry) is distinct from 'object'
       or jsonb_typeof(entry->'id') is distinct from 'string'
       or jsonb_typeof(entry->'result') is distinct from 'object' then return null; end if;
    if (select count(*) from jsonb_object_keys(entry))<>2 then return null; end if;
    candidate_id := entry->>'id';
    if candidate_id=any(seen) then return null; end if;
    seen := array_append(seen,candidate_id);
    select c.value into candidate from jsonb_array_elements(p_candidates) c where c.value->>'id'=candidate_id;
    if not found then return null; end if;
    evidence := entry->'result';
    if evidence ? 'reject' then
      if jsonb_typeof(evidence->'reject') is distinct from 'string'
         or coalesce(evidence->>'reject','') !~ '^[a-z][a-z0-9_]{0,63}$'
         or (select count(*) from jsonb_object_keys(evidence))<>1 then return null; end if;
    else
      if (select count(*) from jsonb_object_keys(evidence))<>11
         or evidence->>'id' is distinct from candidate_id
         or evidence->>'depositTx' is distinct from candidate->>'reportedEscrowTxHash'
         or jsonb_typeof(evidence->'finalizedBlock') is distinct from 'string'
         or coalesce(evidence->>'finalizedBlock','') !~ '^[1-9][0-9]{0,19}$'
         or jsonb_typeof(evidence->'grossAtomic') is distinct from 'string'
         or coalesce(evidence->>'grossAtomic','') !~ '^[1-9][0-9]{0,17}$'
         or jsonb_typeof(evidence->'workerAmountAtomic') is distinct from 'string'
         or coalesce(evidence->>'workerAmountAtomic','') !~ '^[1-9][0-9]{0,17}$'
         or jsonb_typeof(evidence->'feeAtomic') is distinct from 'string'
         or coalesce(evidence->>'feeAtomic','') !~ '^(0|[1-9][0-9]{0,17})$'
         or jsonb_typeof(evidence->'lockedUnassigned') is distinct from 'boolean'
         or jsonb_typeof(evidence->'assigned') is distinct from 'boolean'
         or jsonb_typeof(evidence->'released') is distinct from 'boolean'
         or jsonb_typeof(evidence->'refunded') is distinct from 'boolean'
         or jsonb_typeof(evidence->'disputed') is distinct from 'boolean' then return null; end if;
      if (evidence->>'grossAtomic')::numeric<>(candidate->>'budget')::numeric*1000000
         or (evidence->>'grossAtomic')::numeric<>(evidence->>'workerAmountAtomic')::numeric+(evidence->>'feeAtomic')::numeric
         or (evidence->'lockedUnassigned'='true'::jsonb and
              (p_mode<>'discovery' or evidence->'assigned'='true'::jsonb or evidence->'released'='true'::jsonb
               or evidence->'refunded'='true'::jsonb or evidence->'disputed'='true'::jsonb)) then return null; end if;
      if p_mode='historical_control' and (evidence->'released' is distinct from 'true'::jsonb
         or evidence->'assigned' is distinct from 'true'::jsonb) then return null; end if;
    end if;
  end loop;
  return p_payload;
end;
$$;
revoke all on function autocash_game_private.moltjobs_validate_funding_reply(jsonb,jsonb,text)
  from public, anon, authenticated, service_role;

create function autocash_game_private.moltjobs_funding_tick()
returns integer language plpgsql security definer set search_path='' as $$
declare
  run record;
  s record;
  evidence jsonb;
  candidates jsonb;
  processed integer := 0;
begin
  for run in
    select r.id,r.mode,r.candidates,r.claimed_at,r.expires_at,h.status_code,h.content,h.timed_out,h.id as received
    from autocash_game_private.moltjobs_funding_runs r
    left join net._http_response h on h.id=r.request_id
    where r.outcome='queued' and (h.id is not null or r.expires_at<=now())
    order by r.started_at limit 2 for update of r skip locked
  loop
    evidence := null;
    if run.claimed_at is not null and run.received is not null and run.status_code=200
       and not coalesce(run.timed_out,false) and octet_length(run.content)<=16000
       and pg_input_is_valid(run.content,'jsonb') then
      evidence := autocash_game_private.moltjobs_validate_funding_reply(run.content::jsonb,run.candidates,run.mode);
    end if;
    update autocash_game_private.moltjobs_funding_runs set
      ticket_hash=null, completed_at=now(), http_status=run.status_code, report=evidence,
      outcome=case when evidence is null then 'failed' else 'complete' end where id=run.id;
    processed := processed+1;
  end loop;

  select completed_at,report into s from autocash_game_private.moltjobs_scout
    where singleton and outcome='complete' and completed_at>now()-interval '2 hours';
  if not found or jsonb_typeof(s.report->'candidates') is distinct from 'array' then return processed; end if;
  if exists(select 1 from autocash_game_private.moltjobs_funding_runs where mode='discovery' and source_completed_at=s.completed_at)
     then return processed; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'budget',r.budget,'reportedEscrowTxHash',r.hash)
    order by r.ordinality),'[]'::jsonb) into candidates from (
      select a.value->>'id' as id, a.value->>'budget' as budget, a.value->>'reportedEscrowTxHash' as hash, a.ordinality
      from jsonb_array_elements(s.report->'candidates') with ordinality a
      where a.value->>'id' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        and a.value->>'budget' ~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' and a.value->>'budget' !~ '^0+(\.0+)?$'
        and a.value->>'reportedEscrowTxHash' ~ '^0x[a-f0-9]{64}$'
        and a.value->>'reportedEscrowTxHash' !~ '^0x0{64}$'
      order by a.ordinality limit 3
    ) r;
  if autocash_game_private.moltjobs_queue_funding('discovery',s.completed_at,candidates) is not null
    then processed:=processed+1; end if;
  return processed;
end;
$$;
revoke all on function autocash_game_private.moltjobs_funding_tick() from public, anon, authenticated, service_role;

-- Administrators can run this single known released deposit through the exact
-- same production wiring. No arbitrary control parameters or activation path.
create function autocash_game_private.moltjobs_queue_funding_control()
returns uuid language sql security definer set search_path='' as $$
  select autocash_game_private.moltjobs_queue_funding('historical_control',null,
    '[{"id":"078f1c4a-37b9-4957-b8f7-b73dd32d90ed","budget":"5","reportedEscrowTxHash":"0x87e2fa3d94738525fba80d5b3463afd93a9c4324dc415f5d0d8de1f8552038d8"}]'::jsonb);
$$;
revoke all on function autocash_game_private.moltjobs_queue_funding_control() from public, anon, authenticated, service_role;

create function autocash_game_private.moltjobs_scheduled_tick()
returns text language plpgsql security definer set search_path='' as $$
declare discovery_outcome text;
begin
  discovery_outcome := autocash_game_private.moltjobs_scout_tick();
  begin
    perform autocash_game_private.moltjobs_funding_tick();
  exception when others then
    -- The nested block is a subtransaction: keep the discovery tick committed.
    raise warning 'MoltJobs funding proof scheduler failed (%).', sqlstate;
  end;
  return discovery_outcome;
end;
$$;
revoke all on function autocash_game_private.moltjobs_scheduled_tick() from public, anon, authenticated, service_role;

select cron.schedule('rise-moltjobs-scout','* * * * *','select autocash_game_private.moltjobs_scheduled_tick()');
notify pgrst, 'reload schema';
commit;
