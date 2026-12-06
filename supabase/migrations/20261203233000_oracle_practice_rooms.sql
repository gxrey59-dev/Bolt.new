create table public.oracle_practice_rooms (
  host_hash text primary key, pair_hash text unique not null, source_hash text not null,
  expires_at timestamptz not null default now() + interval '30 minutes',
  board text not null default '', question text not null default '', question_id text not null default '',
  seen_at timestamptz, step integer not null default 0, pending jsonb, result text not null default ''
);
alter table public.oracle_practice_rooms enable row level security;
revoke all on table public.oracle_practice_rooms from public, anon, authenticated;
grant select, insert, update, delete on public.oracle_practice_rooms to service_role;
create function public.oracle_start_practice(h text,p text,s text) returns boolean
language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(62031283);
  delete from public.oracle_practice_rooms where expires_at <= now();
  if (select count(*) from public.oracle_practice_rooms) >= 128 or
     (select count(*) from public.oracle_practice_rooms where source_hash=s) >= 6 then return false; end if;
  insert into public.oracle_practice_rooms(host_hash,pair_hash,source_hash) values(h,p,s);
  return true;
end $$;
revoke all on function public.oracle_start_practice(text,text,text) from public,anon,authenticated;
grant execute on function public.oracle_start_practice(text,text,text) to service_role;
