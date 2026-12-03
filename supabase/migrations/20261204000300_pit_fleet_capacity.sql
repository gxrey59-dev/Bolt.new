begin;
create table autocash_game_private.pit_fleet_capacity (
  owner_id uuid primary key references public.app_operators(user_id),
  max_devices int not null check (max_devices between 64 and 101)
);
alter table autocash_game_private.pit_fleet_capacity enable row level security;
revoke all on autocash_game_private.pit_fleet_capacity from public,anon,authenticated;
-- Keep the running dispatcher's other operations and its owner-scoped lock intact.
do $$
declare
  current_body text := pg_get_functiondef('public.rise_pit_operations(text,uuid,jsonb)'::regprocedure);
  marker constant text := 'where owner_id=own)>=64 then';
begin
  if cardinality(string_to_array(current_body, marker)) <> 2 then
    raise exception 'Unexpected fleet admission guard';
  end if;
  execute replace(current_body, marker, 'where owner_id=own)>=coalesce((select max_devices from autocash_game_private.pit_fleet_capacity where owner_id=own),64) then');
end $$;
commit;
