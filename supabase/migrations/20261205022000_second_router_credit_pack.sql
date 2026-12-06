create or replace function public.rise_pit_taxed_pack_paid(buyer uuid, request_id uuid, stripe_session text, payment_intent text, subtotal integer, tax_cents integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if subtotal is null or subtotal not in (500,2000) or tax_cents<0 or tax_cents>subtotal or stripe_session !~ '^cs_live_[A-Za-z0-9]+$' or
    payment_intent !~ '^pi_[A-Za-z0-9]+$' or buyer is null or request_id is null or tax_cents is null then
    raise exception 'Invalid taxed pack receipt';
  end if;
  if not exists(select 1 from autocash_game_private.pit_packs p where p.user_id=buyer and p.request_key=request_id
    and (p.amount,p.units) in ((500,100),(2000,500)) and p.amount=subtotal) then
    raise exception 'Receipt does not match reserved credit pack';
  end if;
  perform public.rise_pit_service('fulfill_pack',jsonb_build_object(
    'user',buyer,'key',request_id,'session',stripe_session,'pi',payment_intent,'amount',subtotal));
  if tax_cents>0 then
    insert into autocash_game_private.pit_journal(provider,source_key,currency,amount_minor,debit_account,credit_account)
    values('stripe-pack-tax',payment_intent,'USD',tax_cents,'stripe_clearing','sales_tax_payable') on conflict do nothing;
    if not exists(select 1 from autocash_game_private.pit_journal where provider='stripe-pack-tax' and source_key=payment_intent and amount_minor=tax_cents)
       then raise exception 'Tax differs from the original receipt'; end if;
  elsif exists(select 1 from autocash_game_private.pit_journal where provider='stripe-pack-tax' and source_key=payment_intent) then
    raise exception 'Tax differs from the original receipt';
  end if;
  return true;
end $$;
