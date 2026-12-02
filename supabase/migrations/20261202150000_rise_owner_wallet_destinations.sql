begin;
create function public.rise_is_owner_evm_destination(p_address text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from autocash_game_private.wallet_settings
    where singleton and lower(btrim(p_address)) in (primary_evm, secondary_evm)
  )
$$;
revoke all on function public.rise_is_owner_evm_destination(text) from public, anon, authenticated;
grant execute on function public.rise_is_owner_evm_destination(text) to service_role;

create function autocash_game_private.guard_owner_destination()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  destination text;
begin
  destination := to_jsonb(new)->>tg_argv[0];
  if nullif(btrim(destination), '') is not null
    and not public.rise_is_owner_evm_destination(destination) then
    raise exception 'Destination is not in the owner treasury allowlist.' using errcode='23514';
  end if;
  return new;
end
$$;
revoke all on function autocash_game_private.guard_owner_destination() from public, anon, authenticated;
create trigger withdrawal_config_owner_destination
  before insert or update of destination_address on public.withdrawal_config
  for each row execute function autocash_game_private.guard_owner_destination('destination_address');
create trigger swarm_wallet_owner_destination
  before insert or update of cold_address on public.defi_swarm_wallet
  for each row execute function autocash_game_private.guard_owner_destination('cold_address');

notify pgrst, 'reload schema';
commit;
