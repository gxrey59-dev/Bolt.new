create table autocash_game_private.forge_arrangements (
  id uuid primary key,
  owner_id uuid not null,
  created_at timestamptz not null default now(),
  bpm integer not null check (bpm between 40 and 240),
  bars integer not null check (bars between 1 and 32),
  groove text not null check (groove in ('backbeat','half-time')),
  midi bytea not null
);
create index forge_arrangements_owner_created on autocash_game_private.forge_arrangements(owner_id,created_at desc);
alter table autocash_game_private.forge_arrangements enable row level security;
revoke all on autocash_game_private.forge_arrangements from public, anon, authenticated;

create function public.rise_forge_create(p_id uuid,p_bpm integer,p_bars integer,p_groove text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  owner_id_ uuid := auth.uid();
  track bytea;
  file_bytes bytea;
  tick integer;
  hit integer;
  delay integer;
  notes integer[];
  groove_hit boolean;
  saved uuid;
begin
  if owner_id_ is null or public.is_app_operator() is not true then raise exception 'Operator access required' using errcode='42501'; end if;
  if p_id is null or p_bpm is null or p_bpm not between 40 and 240 or p_bars is null or p_bars not between 1 and 32
     or p_groove is null or p_groove not in ('backbeat','half-time') then raise exception 'Invalid arrangement' using errcode='22023'; end if;
  -- Standard MIDI File type 0, 24 ticks per quarter note. Tempo is a three-byte value.
  track := decode('00ff5103','hex') || substring(int4send(round(60000000.0/p_bpm)::integer) from 2);
  for tick in 0..(p_bars*8-1) loop
    notes := array[42];
    groove_hit := case when p_groove='half-time' then tick%8=4 else tick%8 in (2,6) end;
    if groove_hit then notes:=array_append(notes,38);
    elsif tick%8=0 or (p_groove='backbeat' and tick%8=4) or (p_groove='half-time' and tick%8=5) then notes:=array_append(notes,36); end if;
    delay := case when tick=0 then 0 else 9 end;
    foreach hit in array notes loop
      track := track || decode(lpad(to_hex(delay),2,'0') || '99' || to_hex(hit) || case when hit=42 and tick%2=1 then '36' else '60' end,'hex');
      delay:=0;
    end loop;
    delay:=3;
    foreach hit in array notes loop
      track := track || decode(lpad(to_hex(delay),2,'0') || '89' || to_hex(hit) || '00','hex');
      delay:=0;
    end loop;
  end loop;
  track:=track || decode('09ff2f00','hex');
  file_bytes:=decode('4d546864000000060000000100184d54726b','hex') || int4send(octet_length(track)) || track;
  insert into autocash_game_private.forge_arrangements(id,owner_id,bpm,bars,groove,midi)
    values(p_id,owner_id_,p_bpm,p_bars,p_groove,file_bytes) on conflict(id) do nothing;
  select id into saved from autocash_game_private.forge_arrangements where id=p_id and owner_id=owner_id_ and bpm=p_bpm and bars=p_bars and groove=p_groove;
  if saved is null then raise exception 'Arrangement request changed' using errcode='22023'; end if;
  return saved;
end $$;

create function public.rise_forge_recent()
returns table(id uuid, created_at timestamptz, bpm integer, bars integer, groove text)
language sql security definer stable set search_path='' as $$
  select f.id,f.created_at,f.bpm,f.bars,f.groove from autocash_game_private.forge_arrangements f
  where f.owner_id=auth.uid() and public.is_app_operator() order by f.created_at desc,f.id limit 20
$$;

create function public.rise_forge_download(p_id uuid)
returns text language sql security definer stable set search_path='' as $$
  select encode(f.midi,'hex') from autocash_game_private.forge_arrangements f
  where f.id=p_id and f.owner_id=auth.uid() and public.is_app_operator()
$$;
revoke all on function public.rise_forge_create(uuid,integer,integer,text),public.rise_forge_recent(),public.rise_forge_download(uuid) from public,anon;
grant execute on function public.rise_forge_create(uuid,integer,integer,text),public.rise_forge_recent(),public.rise_forge_download(uuid) to authenticated;
