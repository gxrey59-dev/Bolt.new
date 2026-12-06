begin;
create table autocash_game_private.pit_agent_control(
  singleton boolean primary key default true check(singleton), stopped boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into autocash_game_private.pit_agent_control default values;
create table autocash_game_private.pit_router_runs(
  id bigint generated always as identity primary key, user_id uuid not null, at timestamptz not null default now(),
  result jsonb not null
);
create table autocash_game_private.pit_packs(
  user_id uuid not null, request_key uuid not null, session_id text unique, price_id text not null,
  amount integer not null check(amount>0), units integer not null check(units between 1 and 10000),
  pi text unique, state text not null default 'pending' check(state in ('pending','paid','void')),
  primary key(user_id,request_key), created_at timestamptz not null default now()
);
create table autocash_game_private.pit_pack_risk(
  pi text primary key, recorded_at timestamptz not null default now()
);
alter table autocash_game_private.pit_agent_control enable row level security;
alter table autocash_game_private.pit_router_runs enable row level security;
alter table autocash_game_private.pit_packs enable row level security;
alter table autocash_game_private.pit_pack_risk enable row level security;
revoke all on autocash_game_private.pit_agent_control,autocash_game_private.pit_router_runs,autocash_game_private.pit_packs,autocash_game_private.pit_pack_risk from public,anon,authenticated;

create function public.rise_pit_service(a text, x jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid := (x->>'user')::uuid;
        k uuid := (x->>'key')::uuid;
        p autocash_game_private.pit_packs%rowtype;
        snapshot jsonb;
begin
  if a='reserve_pack' then
    insert into autocash_game_private.pit_packs(user_id,request_key,price_id,amount,units)
      values(u,k,x->>'price',(x->>'amount')::int,(x->>'units')::int) on conflict do nothing;
    select * into strict p from autocash_game_private.pit_packs where user_id=u and request_key=k;
    return to_jsonb(p);
  elsif a='bind_pack' then
    update autocash_game_private.pit_packs set session_id=x->>'session'
      where user_id=u and request_key=k and (session_id is null or session_id=x->>'session');
    if not found then raise exception 'Unknown checkout reservation'; end if;
  elsif a='fulfill_pack' then
    perform pg_advisory_xact_lock(hashtextextended(x->>'pi',12));
    update autocash_game_private.pit_packs
      set session_id=x->>'session',pi=x->>'pi',state=case when exists(select 1 from autocash_game_private.pit_pack_risk where pi=x->>'pi') then 'void' else 'paid' end
      where user_id=u and request_key=k and amount=(x->>'amount')::int
        and (session_id is null or session_id=x->>'session') and (pi is null or pi=x->>'pi');
    if not found then raise exception 'Paid Checkout did not match its pack reservation'; end if;
  elsif a='reverse_pack' then
    perform pg_advisory_xact_lock(hashtextextended(x->>'pi',12));
    insert into autocash_game_private.pit_pack_risk(pi) values(x->>'pi') on conflict do nothing;
    update autocash_game_private.pit_packs set state='void' where pi=x->>'pi';
  elsif a='log_run' then
    perform pg_advisory_xact_lock(hashtextextended(u::text,40));
    if (select stopped from autocash_game_private.pit_agent_control where singleton for share) then
      raise exception 'Router paused';
    end if;
    if (select count(*) from autocash_game_private.pit_router_runs where user_id=u and at > now()-interval '1 minute') >= 5 then
      raise exception 'Router rate limit';
    end if;
    if (select count(*) from autocash_game_private.pit_router_runs where user_id=u) >= 3 +
       (select coalesce(sum(units),0) from autocash_game_private.pit_packs where user_id=u and state='paid') then
      raise exception 'Router credits exhausted';
    end if;
    insert into autocash_game_private.pit_router_runs(user_id,result) values(u,x->'result');
  elsif a='stop' then
    update autocash_game_private.pit_agent_control set stopped=true,updated_at=now() where singleton;
  elsif a='resume' then
    update autocash_game_private.pit_agent_control set stopped=false,updated_at=now() where singleton;
  elsif a='snapshot' then
    select jsonb_build_object(
      'stopped',(select stopped from autocash_game_private.pit_agent_control where singleton),
      'routerRuns',(select coalesce(jsonb_agg(to_jsonb(r) order by id desc),'[]') from
        (select id,at,result from autocash_game_private.pit_router_runs where user_id=u order by id desc limit 10) r),
      'merchant',(select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc),'[]') from
        (select created_at,settled_at,transaction_hash,amount_minor from autocash_game_private.agent_merchant_receipts order by created_at desc limit 20) r),
      'wallet',(select primary_evm from autocash_game_private.wallet_settings where singleton),
      'creditsAvailable',greatest(0,3+(select coalesce(sum(units),0) from autocash_game_private.pit_packs where user_id=u and state='paid')-(select count(*) from autocash_game_private.pit_router_runs where user_id=u)),
      'paidPackUnits',(select coalesce(sum(units),0) from autocash_game_private.pit_packs where user_id=u and state='paid'),
      'revokedPacks',(select count(*) from autocash_game_private.pit_packs where user_id=u and state='void')
    ) into snapshot;
    return snapshot;
  else raise exception 'Unknown pit service action';
  end if;
  return 'true'::jsonb;
end $$;
revoke all on function public.rise_pit_service(text,jsonb) from public,anon,authenticated;
grant execute on function public.rise_pit_service(text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
