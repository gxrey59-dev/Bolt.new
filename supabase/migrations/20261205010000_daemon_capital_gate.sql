begin;

create schema if not exists daemon_capital_private;
revoke all on schema daemon_capital_private from public, anon, authenticated;

create table if not exists daemon_capital_private.control (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('HALTED','REVIEW')),
  version bigint not null default 0,
  heartbeat_until timestamptz,
  reason text not null,
  last_seq bigint not null default 0,
  last_hash text not null default repeat('0',64)
);
insert into daemon_capital_private.control(singleton, mode, reason) values (true, 'HALTED', 'Initial reconciliation required')
on conflict (singleton) do nothing;
create table if not exists daemon_capital_private.events (
  seq bigint primary key, at timestamptz not null, public_time text not null,
  kind text not null, decision text not null, commitment text not null, previous_hash text not null, hash text not null,
  sealed jsonb not null
);
create table if not exists daemon_capital_private.requests (
  actor uuid not null, request_id uuid not null, op text not null, request_hash text not null,
  response jsonb not null, primary key(actor, request_id)
);
alter table daemon_capital_private.control enable row level security;
alter table daemon_capital_private.events enable row level security;
alter table daemon_capital_private.requests enable row level security;
revoke all on all tables in schema daemon_capital_private from public, anon, authenticated;

-- Every caller holds the singleton row lock. No sequence gap can be opened by rollback.
create or replace function daemon_capital_private.append_event(k text, d text, payload jsonb, stamp timestamptz)
returns jsonb language plpgsql set search_path = pg_catalog, daemon_capital_private as $$
declare n bigint; prev text; ts text; secret jsonb; commitment text; h text;
begin
  select last_seq+1,last_hash into strict n,prev from control where singleton for update;
  ts := to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  secret := jsonb_build_object('nonce',gen_random_uuid(),'payload',payload);
  commitment := encode(sha256(convert_to(secret::text,'UTF8')),'hex');
  h := encode(sha256(convert_to(concat_ws('|','daemon.log.v1',n::text,ts,k,d,commitment,prev),'UTF8')),'hex');
  insert into events(seq,at,public_time,kind,decision,commitment,previous_hash,hash,sealed)
    values(n,stamp,ts,k,d,commitment,prev,h,secret);
  update control set last_seq=n,last_hash=h where singleton;
  return jsonb_build_object('seq',n,'recordedAt',ts,'kind',k,'decision',d,'commitment',commitment,'previousHash',prev,'hash',h);
end $$;

create or replace function daemon_capital_private.lock_and_expire()
returns timestamptz language plpgsql set search_path = pg_catalog, daemon_capital_private as $$
declare current_state control%rowtype; stamp timestamptz;
begin
  select * into strict current_state from control where singleton for update;
  stamp := clock_timestamp();
  if current_state.mode='REVIEW' and (current_state.heartbeat_until is null or current_state.heartbeat_until<=stamp) then
    update control set mode='HALTED',version=version+1,heartbeat_until=null,reason='Heartbeat expired. Reconcile before restart.' where singleton;
    perform append_event('WATCHDOG','HALTED',jsonb_build_object('previousVersion',current_state.version),stamp);
  end if;
  return stamp;
end $$;

create or replace function daemon_capital_private.state()
returns jsonb language sql stable set search_path = pg_catalog, daemon_capital_private as $$
  select jsonb_build_object('mode',mode,'version',version,'heartbeatUntil',heartbeat_until,'reason',reason,'executionEnabled',false)
    from control where singleton;
$$;

-- The Edge function calls the identity RPC with the operator's JWT. All state changes go through
-- the separate service-only RPC after a server-side evaluation, including idempotent retries.
create or replace function public.rise_daemon_operator()
returns uuid language sql stable security invoker set search_path = pg_catalog, public as $$
  select case when public.is_app_operator() then auth.uid() else null::uuid end;
$$;
revoke all on function public.rise_daemon_operator() from public, anon, authenticated;
grant execute on function public.rise_daemon_operator() to authenticated;

create or replace function public.rise_daemon_command(p_op text, p_actor uuid, p_request_id uuid default null,
 p_input jsonb default '{}'::jsonb, p_evaluation jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,daemon_capital_private as $$
declare ctl control%rowtype; cached requests%rowtype; fingerprint text; result jsonb; event jsonb; action text;
  reasons jsonb; effective text; stamp timestamptz; observation timestamptz; prev_version bigint; policy_as_of timestamptz; corrective_review boolean := false;
begin
  if p_op not in ('tick','status','control','proposal') or p_op is null then raise exception 'Unknown command'; end if;
  if p_actor is null and p_op <> 'tick' then raise exception 'Missing operator'; end if;
  perform lock_and_expire();
  if p_op='tick' or p_op='status' then return state(); end if;
  if p_request_id is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>1048576 then
    return jsonb_build_object('error','Invalid request','status',400);
  end if;
  fingerprint := encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
  select * into cached from requests where actor=p_actor and request_id=p_request_id;
  if found then
    if cached.op<>p_op or cached.request_hash<>fingerprint then
      return jsonb_build_object('error','Request ID already used for different input','status',409);
    end if;
    if p_op='control' then return state(); end if;
    return cached.response;
  end if;
  stamp := lock_and_expire();
  select * into strict ctl from control where singleton;
  prev_version := ctl.version;
  if p_op='control' then
    if not (coalesce(p_input->>'expectedVersion','') ~ '^[0-9]{1,15}$') or
      (p_input->>'expectedVersion')::bigint <> ctl.version then
      return jsonb_build_object('error','Gate version changed. Refresh status.','status',409);
    end if;
    action := p_input->>'action';
    if action not in ('halt','restart','heartbeat') or action is null then
      return jsonb_build_object('error','Unknown control','status',400);
    end if;
    if action in ('halt','restart') and length(btrim(coalesce(p_input->>'reason',''))) not between 1 and 240 then
      return jsonb_build_object('error','A reason of 1 to 240 characters is required','status',400);
    end if;
    if action='restart' then
      if ctl.mode<>'HALTED' or p_input->'reconciled' is distinct from 'true'::jsonb then
        return jsonb_build_object('error','Restart requires a halted gate and a reconciled-book attestation','status',409);
      end if;
      update control set mode='REVIEW',version=version+1,heartbeat_until=stamp+interval '120 seconds',reason=btrim(p_input->>'reason') where singleton;
    elsif action='halt' then
      update control set mode='HALTED',version=version+1,heartbeat_until=null,reason=btrim(p_input->>'reason') where singleton;
    else
      if ctl.mode<>'REVIEW' then return jsonb_build_object('error','A heartbeat cannot reopen a halted gate','status',409); end if;
      update control set version=version+1,heartbeat_until=stamp+interval '120 seconds' where singleton;
    end if;
    result := state();
    perform append_event(upper(action),result->>'mode',jsonb_build_object('operator',p_actor,'requestId',p_request_id,
      'input',p_input,'previousVersion',prev_version,'state',result),stamp);
  else
    action := p_evaluation->>'action';
    if action is null or action not in ('ALLOW','VETO','UNWIND_ONLY') or jsonb_typeof(p_evaluation->'reasons') is distinct from 'array' then
      return jsonb_build_object('error','Invalid policy evaluation','status',400);
    end if;
    if p_input->>'origin' is distinct from 'OPERATOR_ATTESTED' then
      return jsonb_build_object('error','Only operator-attested frames may be logged','status',422);
    end if;
    reasons := p_evaluation->'reasons';
    effective := action;
    -- Repeat the freshness check at the locked commit boundary before trusting a baseline incident.
    begin
      observation := (p_input->>'observedAt')::timestamptz;
      policy_as_of := (p_input->>'asOf')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow then observation := null;
    end;
    if observation is null or policy_as_of is null or observation > policy_as_of or policy_as_of > stamp
      or observation < stamp - interval '30 seconds' or p_evaluation->>'origin' is distinct from 'OPERATOR_ATTESTED' then
      effective := 'VETO'; reasons := reasons||'["snapshot_unverified_at_commit"]'::jsonb;
    elsif p_evaluation->'baselineBreach' = 'true'::jsonb and ctl.mode='REVIEW' then
      corrective_review := action='UNWIND_ONLY';
      update control set mode='HALTED',version=version+1,heartbeat_until=null,reason='Reconciled baseline breached a hard policy limit.'
        where singleton returning * into strict ctl;
      perform append_event('BASELINE_BREACH','HALTED',jsonb_build_object('operator',p_actor,'requestId',p_request_id,
        'inputHash',fingerprint,'baselineBreaches',p_evaluation->'baselineBreaches','gateVersion',ctl.version),stamp);
    end if;
    if corrective_review then
      reasons := reasons||'["corrective_review_only_gate_now_halted"]'::jsonb;
    elsif ctl.mode<>'REVIEW' then
      effective := 'VETO'; reasons := reasons||'["governance_gate_halted"]'::jsonb;
    end if;
    event := append_event('PROPOSAL',effective,jsonb_build_object('operator',p_actor,'requestId',p_request_id,
      'input',p_input,'evaluation',p_evaluation,'effectiveReasons',reasons,'gateVersion',ctl.version),stamp);
    result := jsonb_build_object('decision',effective,'policyDecision',action,'reasons',reasons,'metrics',jsonb_build_object('comparisons',p_evaluation->'comparisons'),
      'receipt',event,'gateVersion',ctl.version,'executionEnabled',false,'policyVersion',p_evaluation->>'policyVersion');
  end if;
  insert into requests(actor,request_id,op,request_hash,response) values(p_actor,p_request_id,p_op,fingerprint,result);
  return result;
end $$;

create or replace function public.rise_daemon_public_audit(p_after bigint default 0)
returns jsonb language sql stable security definer set search_path=pg_catalog,daemon_capital_private as $$
  with eligible as (
    select * from events where seq>greatest(coalesce(p_after,0),0) and at<=statement_timestamp()-interval '24 hours'
    order by seq limit 51
  ), page as (select * from eligible order by seq limit 50)
  select jsonb_build_object('delaySeconds',86400,'receipts',coalesce((select jsonb_agg(jsonb_build_object(
    'seq',seq,'kind',kind,'decision',decision,'recordedAt',public_time,'previousHash',previous_hash,'hash',hash,'commitment',commitment) order by seq)
    from page),'[]'::jsonb),'nextAfter',case when (select count(*) from eligible)>50 then (select max(seq) from page) end);
$$;

revoke all on all functions in schema daemon_capital_private from public,anon,authenticated;
revoke all on function public.rise_daemon_command(text,uuid,uuid,jsonb,jsonb),public.rise_daemon_public_audit(bigint)
 from public,anon,authenticated;
grant execute on function public.rise_daemon_command(text,uuid,uuid,jsonb,jsonb),public.rise_daemon_public_audit(bigint) to service_role;

-- On Supabase the minute watchdog materializes expiry even with no browser open. Checks at every
-- private read or write still evaluate the precise lease deadline independently of cron's cadence.
do $$ begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('rise-daemon-deadman','* * * * *',$job$select public.rise_daemon_command('tick',null)$job$);
  end if;
end $$;
commit;
