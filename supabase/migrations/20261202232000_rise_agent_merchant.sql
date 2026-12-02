begin;
create table autocash_game_private.agent_merchant_receipts (
  payer text not null check(payer ~ '^0x[0-9a-f]{40}$'),
  nonce text not null check(nonce ~ '^0x[0-9a-f]{64}$'),
  request_digest text not null check(request_digest ~ '^[0-9a-f]{64}$'),
  start_block text not null check(start_block ~ '^0x[0-9a-f]{1,16}$'),
  transaction_hash text check(transaction_hash ~ '^0x[0-9a-f]{64}$'),
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  asset text not null default '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  amount_minor integer not null default 10000,
  primary key(payer,nonce),
  check ((settled_at is null) = (transaction_hash is null)),
  check (asset='0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' and amount_minor=10000)
);
alter table autocash_game_private.agent_merchant_receipts enable row level security;
revoke all on autocash_game_private.agent_merchant_receipts from public, anon, authenticated;

create function public.rise_agent_merchant_receipt(op text,p text,n text,d text default null,b text default null,t text default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare did_claim boolean;
        receipt autocash_game_private.agent_merchant_receipts%rowtype;
begin
  if op='claim' then
    insert into autocash_game_private.agent_merchant_receipts(payer,nonce,request_digest,start_block)
      values(p,n,d,b) on conflict do nothing returning true into did_claim;
    return to_jsonb(coalesce(did_claim,false));
  elsif op='finish' then
    if t is null then raise exception 'Missing transaction'; end if;
    update autocash_game_private.agent_merchant_receipts set transaction_hash=t, settled_at=coalesce(settled_at,now())
      where payer=p and nonce=n and (transaction_hash is null or transaction_hash=t);
    if not found then raise exception 'Receipt missing or transaction mismatch'; end if;
    return 'true'::jsonb;
  elsif op='load' then
    select * into receipt from autocash_game_private.agent_merchant_receipts where payer=p and nonce=n;
    if not found then return null; end if;
    return jsonb_build_object('payer',receipt.payer,'nonce',receipt.nonce,'digest',receipt.request_digest,
      'startBlock',receipt.start_block,'transaction',receipt.transaction_hash);
  end if;
  raise exception 'Invalid receipt operation';
end
$$;
revoke all on function public.rise_agent_merchant_receipt(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.rise_agent_merchant_receipt(text,text,text,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
