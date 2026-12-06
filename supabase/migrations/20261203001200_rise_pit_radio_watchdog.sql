begin;
create function autocash_game_private.pit_radio_watchdog()
returns integer language plpgsql security definer set search_path='' as $$
declare w record;
        j autocash_game_private.pit_radio_jobs%rowtype;
        n integer := 0;
        t timestamptz := statement_timestamp();
begin
  -- Finite batch. Acquire the same owner lock as changes made by a buyer or seller.
  for w in select owner_id,min(deadline) from autocash_game_private.pit_radio_jobs q
    where (q.state in ('proposed','queued','leased','delivered') and q.deadline<=t)
       or (q.state='leased' and q.lease_until<=t and (q.attempts>=2 or not exists
          (select 1 from autocash_game_private.pit_radio_alerts where job_id=q.id and kind='lease_expired')))
    group by owner_id order by min(deadline),owner_id limit 12
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(w.owner_id::text,191402)) then continue; end if;
    for j in select * from autocash_game_private.pit_radio_jobs q where owner_id=w.owner_id
      and ((q.state in ('proposed','queued','leased','delivered') and q.deadline<=t)
       or (q.state='leased' and q.lease_until<=t and (q.attempts>=2 or not exists
          (select 1 from autocash_game_private.pit_radio_alerts where job_id=q.id and kind='lease_expired'))))
      order by q.deadline,q.id limit 12 for update skip locked
    loop
      if j.deadline<=t or j.attempts>=2 then
        update autocash_game_private.pit_radio_jobs set state='failed',finished_at=t,lease_token=null,lease_until=null
          where id=j.id;
        perform autocash_game_private.pit_radio_note(w.owner_id,j.id,w.owner_id,'timed_out',jsonb_build_object('automated',true));
        insert into autocash_game_private.pit_radio_alerts(owner_id,job_id,kind,message)
          values(w.owner_id,j.id,'job_timeout','Job deadline or its retry budget expired. No funds or escrow were involved.');
      else
        perform autocash_game_private.pit_radio_note(w.owner_id,j.id,w.owner_id,'lease_expired',jsonb_build_object('automated',true,'attempt',j.attempts));
        insert into autocash_game_private.pit_radio_alerts(owner_id,job_id,kind,message)
          values(w.owner_id,j.id,'lease_expired','Seller lease expired. A new pull can retry with a fresh lease.');
      end if;
      n:=n+1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function autocash_game_private.pit_radio_watchdog() from public,anon,authenticated;
select cron.schedule('rise-pit-radio-watchdog','* * * * *','select autocash_game_private.pit_radio_watchdog()');
commit;
