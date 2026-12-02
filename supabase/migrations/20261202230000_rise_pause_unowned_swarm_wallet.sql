begin;
do $$
declare owner_primary text;
begin
  select primary_evm into strict owner_primary from autocash_game_private.wallet_settings where singleton;
  if exists(select 1 from public.defi_swarm_wallet where id=1 and lower(right(address,2))='ef' and lower(address)<>owner_primary) then
    update public.defi_swarm_wallet set auto_withdraw_enabled=false, updated_at=now()
      where id=1 and lower(right(address,2))='ef' and lower(address)<>owner_primary and auto_withdraw_enabled;
    perform cron.alter_job(job_id := jobid, active := false) from cron.job where jobname='swarm-wallet-worker' and active;
  end if;
end $$;
commit;
