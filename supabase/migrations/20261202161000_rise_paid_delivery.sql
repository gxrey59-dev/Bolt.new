begin;
create table autocash_game_private.paid_jobs (
  invoice_id uuid primary key references autocash_game_private.invoices(id),
  business_name text not null check (char_length(business_name) between 1 and 80),
  contact_email text not null check (char_length(contact_email) between 3 and 120),
  workflow_state text not null default 'awaiting_payment'
    check (workflow_state in ('awaiting_payment','fulfilled')),
  pending_hash text,
  queued_at timestamptz,
  next_check_at timestamptz,
  fulfilled_at timestamptz
);
alter table autocash_game_private.paid_jobs enable row level security;
revoke all on autocash_game_private.paid_jobs from public, anon, authenticated;

create function public.rise_paid_delivery(p_action text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  invoice autocash_game_private.invoices%rowtype;
  job autocash_game_private.paid_jobs%rowtype;
  target text;
  buyer text := p_args->>'payer';
  job_id uuid := nullif(p_args->>'id','')::uuid;
  payment_hash text := p_args->>'hash';
  recent bigint := (extract(epoch from now() - interval '1 hour') * 1000)::bigint;
begin
  select primary_evm into target from autocash_game_private.wallet_settings where singleton;
  if target is null then return jsonb_build_object('error','checkout_unavailable'); end if;
  case p_action
    when 'issue' then
      perform pg_advisory_xact_lock(602221326001);
      if buyer is null or buyer !~ '^0x[0-9a-f]{40}$'
          or buyer in (select primary_evm from autocash_game_private.wallet_settings where singleton
                       union all select secondary_evm from autocash_game_private.wallet_settings where singleton)
      then return jsonb_build_object('error','invalid_payer'); end if;
      if (select count(*) from autocash_game_private.invoices where slug='rise-lead-engine-kit' and created_at>=recent)>=40
         or (select count(*) from autocash_game_private.invoices where slug='rise-lead-engine-kit' and payer=buyer and created_at>=recent)>=8 then
        return jsonb_build_object('error','rate_limited');
      end if;
      select * into invoice from jsonb_populate_record(null::autocash_game_private.invoices,
        public.autocash_game_ledger_v1('issue',jsonb_build_object(
          'id',job_id,'slug','rise-lead-engine-kit','offer_title','RISE Lead Engine Kit',
          'price_cents',19500,'recipient',target,'payer',buyer,'prospect_name','','prospect_contact','')));
      insert into autocash_game_private.paid_jobs(invoice_id,business_name,contact_email)
        values(invoice.id,p_args->>'business_name',p_args->>'contact_email');
      return jsonb_build_object('id',invoice.id,'recipient',invoice.recipient,'amount',invoice.amount);
    when 'proof' then
      select i.* into invoice from autocash_game_private.invoices i join autocash_game_private.paid_jobs j on j.invoice_id=i.id
        where i.id=job_id and i.recipient=target;
      if not found then return null; end if;
      return jsonb_build_object('payer',invoice.payer,'recipient',invoice.recipient,'amount',invoice.amount,
        'created_at',invoice.created_at,'tx_hash',invoice.tx_hash);
    when 'queue' then
      if payment_hash is null or payment_hash !~ '^0x[0-9a-f]{64}$' then return null; end if;
      update autocash_game_private.paid_jobs as j
        set pending_hash=payment_hash,
            queued_at=case when j.pending_hash=payment_hash then j.queued_at else now() end,
            next_check_at=case when j.pending_hash=payment_hash then j.next_check_at else now() end
        from autocash_game_private.invoices as i
        where j.invoice_id=job_id and i.id=j.invoice_id and i.recipient=target and j.workflow_state='awaiting_payment'
          and (j.pending_hash is null or j.pending_hash=payment_hash or j.queued_at < now() - interval '5 minutes');
      return jsonb_build_object('queued',found);
    when 'fulfill' then
      perform pg_advisory_xact_lock(602221326001);
      if payment_hash is null or payment_hash !~ '^0x[0-9a-f]{64}$' then return null; end if;
      select i.* into invoice from autocash_game_private.invoices i join autocash_game_private.paid_jobs j on j.invoice_id=i.id
        where i.id=job_id and i.recipient=target;
      if not found then return null; end if;
      if public.autocash_game_ledger_v1('settle',jsonb_build_object('id',job_id,'hash',payment_hash)) <> 'true'::jsonb
      then return null; end if;
      update autocash_game_private.paid_jobs set workflow_state='fulfilled',pending_hash=null,next_check_at=null,fulfilled_at=coalesce(fulfilled_at,now())
        where invoice_id=job_id returning * into job;
      return jsonb_build_object('state',job.workflow_state,'businessName',job.business_name,'contactEmail',job.contact_email);
    when 'download' then
      if payment_hash is null or payment_hash !~ '^0x[0-9a-f]{64}$' then return null; end if;
      select j.* into job from autocash_game_private.paid_jobs j join autocash_game_private.invoices i on i.id=j.invoice_id
        where i.id=job_id and i.recipient=target and i.tx_hash=payment_hash and j.workflow_state='fulfilled';
      if not found then return null; end if;
      return jsonb_build_object('state',job.workflow_state,'businessName',job.business_name,'contactEmail',job.contact_email);
    else return null;
  end case;
end;
$$;
revoke all on function public.rise_paid_delivery(text,jsonb) from public, anon, authenticated;
grant execute on function public.rise_paid_delivery(text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
