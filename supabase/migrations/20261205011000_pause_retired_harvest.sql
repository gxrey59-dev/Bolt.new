-- The withdrawal service rejects automated harvesting. Keep its definition for audit.
do $$
begin
  perform cron.alter_job(job_id := jobid, active := false)
  from cron.job
  where jobname = 'binance-harvest'
    and active
    and position('/functions/v1/binance-withdraw/harvest' in command) > 0;
end;
$$;
