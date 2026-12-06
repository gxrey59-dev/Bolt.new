begin;

-- Separate the shared MoltJobs clock into independent transactions. In particular,
-- an exception in discovery can no longer suppress proof polling or TaskMarket.
-- Keep the existing minute cadence and preserve an operator-disabled clock.
do $$
declare previous record;
        child_id bigint;
begin
  select jobid, active, schedule into strict previous
    from cron.job where jobname = 'rise-moltjobs-scout' and username = current_user;
  perform cron.alter_job(job_id := previous.jobid,
    command := 'select autocash_game_private.moltjobs_scout_tick()');

  child_id := cron.schedule('rise-escrow-proof', previous.schedule,
    'select autocash_game_private.moltjobs_funding_tick()');
  if not previous.active then perform cron.alter_job(job_id := child_id, active := false); end if;

  child_id := cron.schedule('rise-taskmarket-scout', previous.schedule,
    'select autocash_game_private.taskmarket_tick()');
  if not previous.active then perform cron.alter_job(job_id := child_id, active := false); end if;
end;
$$;

-- This read model does not start jobs or return credentials, queue payloads,
-- provider data, or financial totals. A scheduler tick is not a completed scan.
create function public.rise_engine_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare snapshot jsonb;
        checked_at timestamptz := statement_timestamp();
begin
  if public.is_app_operator() is distinct from true then
    raise exception 'Operator access required' using errcode = '42501';
  end if;

  with roster(ordinal, id, job_name) as (values
    (1, 'superteam', 'rise-omni-controller'),
    (2, 'moltjobs', 'rise-moltjobs-scout'),
    (3, 'taskmarket', 'rise-taskmarket-scout'),
    (4, 'escrow_proof', 'rise-escrow-proof'),
    (5, 'pit_watchdog', 'rise-pit-radio-watchdog')
  ), clocks as (
    select r.ordinal, r.id, last_run.status, last_run.end_time,
      case when j.active is distinct from true or last_run.end_time is null then 'unknown'
           when last_run.end_time < checked_at - interval '3 minutes' then 'stale'
           when last_run.status = 'failed' then 'failed'
           when last_run.status = 'succeeded' then 'running'
           else 'unknown' end as clock
    from roster r
    left join cron.job j on j.jobname = r.job_name and j.username = current_user
    left join lateral (
      select d.status, d.end_time from cron.job_run_details d
      where d.jobid = j.jobid and d.start_time >= checked_at - interval '1 day'
        and d.end_time is not null and d.status in ('succeeded', 'failed')
      order by d.start_time desc, d.runid desc limit 1
    ) last_run on true
  ), evidence as (
    select 'superteam' as id,
      case when c.request_id is not null then 'queued' when c.failures > 0 then 'retry'
           when c.last_success_at is not null then 'complete' else 'scheduled' end as outcome,
      c.last_success_at as observed_at
    from autocash_game_private.omni_controller c where c.singleton
    union all select 'moltjobs', m.outcome, m.completed_at
      from autocash_game_private.moltjobs_scout m where m.singleton
    union all select 'taskmarket', t.last_status, t.checked_at
      from autocash_game_private.taskmarket_scout t where t.singleton
    union all select 'escrow_proof', p.outcome, p.completed_at
      from (select f.outcome, f.completed_at from autocash_game_private.moltjobs_funding_runs f
        where f.mode = 'discovery' order by f.started_at desc, f.id desc limit 1) p
    union all select 'pit_watchdog',
      case when status = 'succeeded' then 'complete' when status = 'failed' then 'failed' end,
      end_time from clocks where id = 'pit_watchdog'
  )
  select jsonb_build_object('version', 1, 'checkedAt', checked_at, 'engines',
    jsonb_agg(jsonb_build_object('id', c.id, 'clock', c.clock, 'tickAt', c.end_time,
      'outcome', case when e.outcome in ('scheduled','queued','complete','retry','failed','no_candidates')
                      then e.outcome else 'unknown' end, 'observedAt', e.observed_at) order by c.ordinal))
    into snapshot from clocks c left join evidence e on e.id = c.id;
  return snapshot;
end;
$$;
revoke all on function public.rise_engine_status() from public, anon, authenticated, service_role;
grant execute on function public.rise_engine_status() to authenticated;
notify pgrst, 'reload schema';
commit;
