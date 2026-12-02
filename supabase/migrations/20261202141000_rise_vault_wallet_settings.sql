begin;
create table autocash_game_private.wallet_settings (
  singleton boolean primary key default true check (singleton),
  primary_evm text not null check (primary_evm ~ '^0x[0-9a-f]{40}$'),
  secondary_evm text not null check (secondary_evm ~ '^0x[0-9a-f]{40}$' and secondary_evm <> primary_evm),
  btc text,
  solana text
);
alter table autocash_game_private.wallet_settings enable row level security;
revoke all on autocash_game_private.wallet_settings from public, anon, authenticated;

create function public.rise_vault_wallet_settings()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select to_jsonb(s) - 'singleton' from autocash_game_private.wallet_settings s where singleton
$$;
revoke all on function public.rise_vault_wallet_settings() from public, anon, authenticated;
grant execute on function public.rise_vault_wallet_settings() to service_role;
notify pgrst, 'reload schema';
commit;
