begin;
-- Serialize database admission with the existing operator stop/resume transaction.
-- Readbacks and reconciliation of already-broadcast transfers remain available.
create function autocash_game_private.rail_pause_gate()
returns trigger language plpgsql security definer set search_path='' as $$
declare stopped_now boolean;
begin
  select c.stopped into stopped_now from autocash_game_private.pit_agent_control c
    where c.singleton for share;
  if stopped_now is distinct from false then
    raise exception 'Router paused';
  end if;
  if tg_argv[0]='legacy_direct_claim' then
    raise exception 'Legacy direct payments closed';
  end if;
  if tg_argv[0]='job_intake' then
    if new.price_minor > 0 then raise exception 'Paid job intake requires wallet controls'; end if;
  end if;
  return new;
end $$;
revoke all on function autocash_game_private.rail_pause_gate() from public,anon,authenticated;
create trigger rail_admit_job before insert on autocash_game_private.pit_radio_jobs
  for each row execute function autocash_game_private.rail_pause_gate('job_intake');
create trigger rail_process_job before update on autocash_game_private.pit_radio_jobs
  for each row execute function autocash_game_private.rail_pause_gate('queue');
create trigger rail_claim_payment before insert on autocash_game_private.agent_merchant_receipts
  for each row execute function autocash_game_private.rail_pause_gate('legacy_direct_claim');
create trigger rail_prepare_payout before insert on autocash_game_private.sweeps
  for each row execute function autocash_game_private.rail_pause_gate('payout_preparation');
commit;
