begin;
create index rise_paid_jobs_pending_checks on autocash_game_private.paid_jobs(next_check_at)
  where workflow_state = 'awaiting_payment' and pending_hash is not null;

create function autocash_game_private.retry_paid_delivery()
returns integer language plpgsql security definer set search_path=''
as $$
declare
  item record;
  attempted integer := 0;
begin
  for item in
    select invoice_id,pending_hash from autocash_game_private.paid_jobs
    where workflow_state='awaiting_payment' and pending_hash is not null
      and next_check_at <= now() and queued_at > now() - interval '2 hours'
    order by next_check_at limit 8 for update skip locked
  loop
    update autocash_game_private.paid_jobs set next_check_at=now()+interval '5 minutes'
      where invoice_id=item.invoice_id;
    perform net.http_post(
      url := 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/paid-delivery',
      body := jsonb_build_object('action','verify','id',item.invoice_id,'txHash',item.pending_hash),
      headers := '{"Content-Type":"application/json"}'::jsonb,
      timeout_milliseconds := 20000);
    attempted := attempted+1;
  end loop;
  return attempted;
end
$$;
revoke all on function autocash_game_private.retry_paid_delivery() from public, anon, authenticated;
select cron.schedule('rise-paid-delivery-finality','*/5 * * * *','select autocash_game_private.retry_paid_delivery()');
commit;
