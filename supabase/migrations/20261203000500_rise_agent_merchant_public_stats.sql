begin;

create index if not exists agent_merchant_verified_payer on autocash_game_private.agent_merchant_receipts (payer) include (amount_minor)
  where settled_at is not null and transaction_hash is not null;

-- Return an intentionally sparse, all-time aggregate. Never return a payer,
-- nonce, digest, transaction hash, or the timestamp of any buyer activity.
create function public.rise_agent_merchant_public_stats()
returns jsonb
language sql
stable
security definer
set search_path=''
as $$
  with by_wallet as (
    select payer, count(*) as calls, sum(amount_minor) as amount_atomic
    from autocash_game_private.agent_merchant_receipts
    where settled_at is not null and transaction_hash is not null
    group by payer
  )
  select jsonb_build_object(
    'verifiedCalls', coalesce(sum(calls), 0),
    'uniqueBuyerWallets', count(*),
    'repeatBuyerWallets', count(*) filter (where calls > 1),
    'grossUsdcAtomic', coalesce(sum(amount_atomic), 0)::text
  ) from by_wallet;
$$;
revoke all on function public.rise_agent_merchant_public_stats() from public, anon, authenticated;
grant execute on function public.rise_agent_merchant_public_stats() to service_role;

notify pgrst, 'reload schema';
commit;
