-- Private inputs to BaseJobEscrow's owner and beneficiary constructor arguments.
-- Separate from both the deployed escrow address and its reserve cage.
alter table autocash_game_private.wallet_settings
  add column escrow_controller text,
  add column escrow_treasury text,
  add constraint escrow_roles_together check ((escrow_controller is null) = (escrow_treasury is null)),
  add constraint escrow_role_addresses check (
    escrow_controller ~ '^0x[0-9a-f]{40}$' and escrow_treasury ~ '^0x[0-9a-f]{40}$'
    and escrow_controller not in ('0x0000000000000000000000000000000000000000','0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')
    and escrow_treasury not in ('0x0000000000000000000000000000000000000000','0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')
  );
