begin;
-- Release is explicit. Existing private receipts, including internal proofs, remain private.
create table autocash_game_private.pit_public_receipt_releases (
  public_id bigint generated always as identity primary key,
  payer text not null,
  nonce text not null,
  unique (payer,nonce),
  foreign key (payer,nonce) references autocash_game_private.agent_merchant_receipts(payer,nonce)
);
alter table autocash_game_private.pit_public_receipt_releases enable row level security;
revoke all on autocash_game_private.pit_public_receipt_releases from public,anon,authenticated;

create function public.rise_public_receipt_status() returns jsonb
language sql stable security definer set search_path='' as $$
  with released as (
    select p.public_id,r.amount_minor
    from autocash_game_private.pit_public_receipt_releases p
    join autocash_game_private.agent_merchant_receipts r using(payer,nonce)
    where r.transaction_hash is not null and r.settled_at is not null
    and not exists(select from autocash_game_private.pit_journal j
      where j.provider='base-merchant-internal-proof' and j.source_key=r.payer||':'||r.nonce)
  ), recent as (select * from released order by public_id desc limit 50),
  totals as (select public.rise_agent_merchant_public_stats() as stats)
  select jsonb_build_object('confirmedCount',stats->>'verifiedCalls','grossAtomic',stats->>'grossUsdcAtomic',
    'publicCount',(select count(*)::text from released),
    'receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',public_id::text,'amountAtomic',amount_minor::text)
      order by public_id desc),'[]') from recent)) from totals;
$$;
revoke all on function public.rise_public_receipt_status() from public,anon,authenticated;
grant execute on function public.rise_public_receipt_status() to service_role;
notify pgrst, 'reload schema';
commit;
