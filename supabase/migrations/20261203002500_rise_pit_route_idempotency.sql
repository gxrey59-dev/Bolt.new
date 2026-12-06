begin;
alter table autocash_game_private.pit_router_runs add column request_key uuid, add column request_digest text;
create unique index pit_router_once on autocash_game_private.pit_router_runs(user_id,request_key) where request_key is not null;
create index pit_router_rate_window on autocash_game_private.pit_router_runs(user_id,at desc);
create function public.rise_pit_route_once(actor uuid, key uuid, digest text, solved jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior autocash_game_private.pit_router_runs%rowtype;
begin
  if not exists(select 1 from public.app_operators where user_id=actor) then raise exception 'Operator access required' using errcode='42501'; end if;
  if key is null or digest is null or digest !~ '^[0-9a-f]{64}$' then raise exception 'Invalid router request key'; end if;
  if solved is not null then perform pg_advisory_xact_lock(hashtextextended(actor::text,40)); end if;
  select * into prior from autocash_game_private.pit_router_runs where user_id=actor and request_key=key;
  if found then
    if prior.request_digest<>digest then raise exception 'Router idempotency key already belongs to another job'; end if;
    return prior.result;
  end if;
  if (select stopped from autocash_game_private.pit_agent_control where singleton for share) then raise exception 'Router paused'; end if;
  if (select count(*) from autocash_game_private.pit_router_runs where user_id=actor and at>now()-interval '1 minute')>=5 then raise exception 'Router rate limit'; end if;
  if (select count(*) from autocash_game_private.pit_router_runs where user_id=actor)>=3+
     (select coalesce(sum(units),0) from autocash_game_private.pit_packs where user_id=actor and state='paid') then raise exception 'Router credits exhausted'; end if;
  if solved is null then return null; end if;
  insert into autocash_game_private.pit_router_runs(user_id,request_key,request_digest,result) values(actor,key,digest,solved);
  return solved;
end $$;
revoke all on function public.rise_pit_route_once(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.rise_pit_route_once(uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
