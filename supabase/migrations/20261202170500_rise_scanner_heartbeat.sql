begin;
create function public.rise_scanner_heartbeat()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare snapshot jsonb;
begin
  if public.is_app_operator() is distinct from true then
    raise exception 'Operator access required' using errcode = '42501';
  end if;

  with responses as materialized (
    select created, case when pg_input_is_valid(content, 'jsonb') then content::jsonb end as body
    from net._http_response
    where status_code = 200 and created > now() - interval '10 minutes'
    order by created desc, id desc
    limit 100
  )
  select jsonb_build_object('checkedAt',created,'scanned',body->'scanned','halted',body->'killSwitchTripped')
  into snapshot
  from responses
  where jsonb_typeof(body->'scanned')='number'
    and jsonb_typeof(body->'killSwitchTripped')='boolean'
    and jsonb_typeof(body->'signals')='number'
    and jsonb_typeof(body->'tradesOpened')='number'
    and jsonb_typeof(body->'tradesClosed')='number'
  order by created desc
  limit 1;

  return snapshot;
end
$$;
revoke all on function public.rise_scanner_heartbeat() from public, anon, authenticated;
grant execute on function public.rise_scanner_heartbeat() to authenticated;
notify pgrst, 'reload schema';
commit;
