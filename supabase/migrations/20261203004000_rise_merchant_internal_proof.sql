begin;

-- Classify a known proof by its exact existing confirmed receipt. The transaction hash
-- must be supplied privately at execution, never committed. Original receipt and
-- journal history stay intact and the adjustment does not move funds.
create function public.rise_agent_merchant_mark_internal_proof(p_tx text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  receipt autocash_game_private.agent_merchant_receipts%rowtype;
  original autocash_game_private.pit_journal%rowtype;
  proof_source text;
  inserted boolean;
begin
  if p_tx is null or octet_length(p_tx)<>66 or p_tx !~ '^0x[0-9a-fA-F]{64}$' then
    raise exception 'Invalid Base transaction hash';
  end if;

  begin
    select * into strict receipt from autocash_game_private.agent_merchant_receipts
      where transaction_hash=lower(p_tx) and settled_at is not null for share;
  exception
    when no_data_found then raise exception 'No verified merchant receipt for transaction';
    when too_many_rows then raise exception 'Merchant transaction matches more than one receipt';
  end;

  proof_source := receipt.payer||':'||receipt.nonce;
  select * into original from autocash_game_private.pit_journal
    where provider='base-merchant' and source_key=proof_source for share;
  if not found or original.currency<>'USDC' or original.amount_minor<>receipt.amount_minor or
     original.debit_account<>'base_receipts_pending_finality' or original.credit_account<>'merchant_report_income' then
    raise exception 'Original merchant journal entry is missing or inconsistent';
  end if;

  insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account)
  values('base-merchant-internal-proof',proof_source,original.currency,original.amount_minor,'merchant_report_income','internal_proof_clearing')
  on conflict(provider,source_key) do nothing returning true into inserted;
  if inserted is true then
    insert into public.pit_change_pulse default values;
    return true;
  end if;
  if not exists (
    select 1 from autocash_game_private.pit_journal
    where provider='base-merchant-internal-proof' and source_key=proof_source and currency='USDC'
      and amount_minor=original.amount_minor and debit_account='merchant_report_income' and credit_account='internal_proof_clearing'
  ) then raise exception 'Existing internal proof adjustment is inconsistent'; end if;
  return false;
end $$;
revoke all on function public.rise_agent_merchant_mark_internal_proof(text) from public,anon,authenticated;
grant execute on function public.rise_agent_merchant_mark_internal_proof(text) to service_role;

-- Preserve baseConfirmedMinor as gross recorded receipts, not external revenue.
-- Split out known internal proofs without treating the rest as external.
create or replace function public.rise_pit_journal_summary(actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with permitted as (
    select 1 from public.app_operators where user_id=actor
  ), base as (
    select
      coalesce(sum(amount_minor) filter (where provider='base-merchant'),0) as gross,
      coalesce(sum(amount_minor) filter (where provider='base-merchant-internal-proof'),0) as proof
    from autocash_game_private.pit_journal
    where provider in ('base-merchant','base-merchant-internal-proof') and exists(select 1 from permitted)
  )
  select jsonb_build_object(
    'baseConfirmedMinor',base.gross,
    'baseInternalProofMinor',base.proof,
    'baseUnclassifiedMinor',base.gross-base.proof,
    'merchantReceipts',(select coalesce(jsonb_agg(to_jsonb(recent) order by created_at desc),'[]')
      from (select r.created_at,r.settled_at,r.transaction_hash,r.amount_minor,
        case when j.source_key is not null then 'internal_proof' else 'unclassified' end as origin
        from autocash_game_private.agent_merchant_receipts r
        left join autocash_game_private.pit_journal j on
          j.provider='base-merchant-internal-proof' and j.source_key=r.payer||':'||r.nonce
        order by r.created_at desc,r.payer,r.nonce limit 20) recent),
    'stripePackGrossCents',(select coalesce(sum(j.amount_minor),0) from autocash_game_private.pit_journal j
      join autocash_game_private.pit_packs p on p.pi=j.source_key where j.provider='stripe-pack' and p.user_id=actor),
    'refundedOrHeldPacks',(select count(*) from autocash_game_private.pit_packs where user_id=actor and state='void'),
    'latestRunAt',(select max(at) from autocash_game_private.pit_router_runs where user_id=actor)
  ) from base where exists(select 1 from permitted)
$$;
revoke all on function public.rise_pit_journal_summary(uuid) from public,anon,authenticated;
grant execute on function public.rise_pit_journal_summary(uuid) to service_role;

notify pgrst,'reload schema';
commit;
