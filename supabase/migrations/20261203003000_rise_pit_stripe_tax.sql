begin;
create table autocash_game_private.pit_pack_catalog(
  singleton boolean primary key default true check(singleton),
  stripe_price text not null check(stripe_price ~ '^price_[A-Za-z0-9]+$')
);
alter table autocash_game_private.pit_pack_catalog enable row level security;
revoke all on autocash_game_private.pit_pack_catalog from public,anon,authenticated;

create function public.rise_pit_pack_price() returns text
language sql stable security definer set search_path='' as $$
 select stripe_price from autocash_game_private.pit_pack_catalog where singleton
$$;

create function public.rise_pit_taxed_pack_paid(buyer uuid, request_id uuid, stripe_session text, payment_intent text, subtotal integer, tax_cents integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if subtotal<>500 or tax_cents<0 or tax_cents>500 or stripe_session !~ '^cs_live_[A-Za-z0-9]+$' or
    payment_intent !~ '^pi_[A-Za-z0-9]+$' or buyer is null or request_id is null or tax_cents is null then
    raise exception 'Invalid taxed pack receipt';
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

revoke all on function public.rise_pit_pack_price() from public,anon,authenticated;
grant execute on function public.rise_pit_pack_price() to service_role;
revoke all on function public.rise_pit_taxed_pack_paid(uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.rise_pit_taxed_pack_paid(uuid,uuid,text,text,integer,integer) to service_role;
notify pgrst,'reload schema';
commit;
