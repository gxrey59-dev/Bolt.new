begin;
create schema autocash_game_private;
revoke all on schema autocash_game_private from public, anon, authenticated;
create table autocash_game_private.invoices (
  id uuid primary key, slug text not null, offer_title text not null, price_cents integer not null check (price_cents > 0),
  recipient text not null, payer text not null, amount bigint not null unique check (amount > 0),
  created_at bigint not null, prospect_name text not null, prospect_contact text not null,
  tx_hash text unique, settled_at bigint
);
create table autocash_game_private.sweeps (
  id uuid primary key, payer text not null, recipient text not null, amount bigint not null check (amount > 0),
  created_at bigint not null, tx_hash text unique, finalized_at bigint
);
create unique index autocash_game_one_open_sweep on autocash_game_private.sweeps(payer) where finalized_at is null;
alter table autocash_game_private.invoices enable row level security;
alter table autocash_game_private.sweeps enable row level security;
revoke all on all tables in schema autocash_game_private from public, anon, authenticated;

create function public.autocash_game_ledger_v1(p_action text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_id uuid;
  v_payer text := p_args->>'payer';
  v_hash text := p_args->>'hash';
  v_base bigint;
  v_units bigint;
  v_eligible bigint;
  v_count integer;
  v_invoice autocash_game_private.invoices%rowtype;
  v_sweep autocash_game_private.sweeps%rowtype;
begin
  v_id := nullif(p_args->>'id','')::uuid;

  if p_action in ('issue','settle','prepare','cancel','reserve','finish') then
    perform pg_advisory_xact_lock(602221326001);
  end if;

  case p_action
    when 'summary' then
      return (select jsonb_build_object('verifiedOrdersCount', count(*), 'verifiedOrdersRevenueUsd', coalesce(sum(price_cents),0)::numeric / 100)
        from autocash_game_private.invoices where tx_hash is not null);
    when 'invoice' then
      select * into v_invoice from autocash_game_private.invoices where id = v_id;
      return case when found then to_jsonb(v_invoice) else null end;
    when 'issue' then
      v_base := (p_args->>'price_cents')::bigint * 10000;
      if v_base is null or v_base < 10000 or v_base > 1000000000000 then raise exception 'Invalid invoice price'; end if;
      select coalesce(max(amount),v_base) + 1 into v_units
        from autocash_game_private.invoices where amount > v_base and amount < v_base + 10000;
      if v_units >= v_base + 10000 then raise exception 'Invoice capacity exhausted'; end if;
      insert into autocash_game_private.invoices (id,slug,offer_title,price_cents,recipient,payer,amount,created_at,prospect_name,prospect_contact)
        values (v_id,p_args->>'slug',p_args->>'offer_title',(p_args->>'price_cents')::integer,p_args->>'recipient',v_payer,
          v_units,v_now,p_args->>'prospect_name',p_args->>'prospect_contact') returning * into v_invoice;
      return to_jsonb(v_invoice);
    when 'settle' then
      update autocash_game_private.invoices set tx_hash=v_hash, settled_at=v_now
        where id=v_id and tx_hash is null and not exists (
          select 1 from autocash_game_private.invoices where tx_hash=v_hash
        );
      return to_jsonb(exists (select 1 from autocash_game_private.invoices where id=v_id and tx_hash=v_hash));
    when 'get_sweep' then
      select * into v_sweep from autocash_game_private.sweeps where id=v_id and payer=v_payer;
      return case when found then to_jsonb(v_sweep) else null end;
    when 'cancel' then
      delete from autocash_game_private.sweeps where id=v_id and payer=v_payer and tx_hash is null and finalized_at is null;
      get diagnostics v_count = row_count;
      return to_jsonb(v_count = 1);
    when 'reserve' then
      update autocash_game_private.sweeps set tx_hash=v_hash where id=v_id and payer=v_payer and tx_hash is null
        and not exists(select 1 from autocash_game_private.sweeps where tx_hash=v_hash);
      return to_jsonb(exists(select 1 from autocash_game_private.sweeps where id=v_id and payer=v_payer and tx_hash=v_hash));
    when 'finish' then
      update autocash_game_private.sweeps set finalized_at=v_now
        where id=v_id and payer=v_payer and tx_hash=v_hash and finalized_at is null;
      return to_jsonb(exists(select 1 from autocash_game_private.sweeps where id=v_id and payer=v_payer and tx_hash=v_hash and finalized_at is not null));
    when 'sweep_status','prepare' then
      select greatest(0,
        (select coalesce(sum(amount),0) from autocash_game_private.invoices where recipient=v_payer and tx_hash is not null)
        - (select coalesce(sum(amount),0) from autocash_game_private.sweeps where payer=v_payer and finalized_at is not null)) into v_eligible;
      select * into v_sweep from autocash_game_private.sweeps where payer=v_payer and finalized_at is null;
      if p_action='sweep_status' then
        return jsonb_build_object('eligibleUnits',v_eligible,'pending',case when found then to_jsonb(v_sweep) else null end);
      end if;
      v_units := (p_args->>'amount')::bigint;
      if found then return jsonb_build_object('error','An existing sweep needs reconciliation first.'); end if;
      if v_units is null or v_units <= 0 or v_units > v_eligible then
        return jsonb_build_object('error','Amount exceeds finalized, unswept checkout receipts.');
      end if;
      insert into autocash_game_private.sweeps(id,payer,recipient,amount,created_at)
        values(v_id,v_payer,p_args->>'recipient',v_units,v_now) returning * into v_sweep;
      return to_jsonb(v_sweep);
    else
      raise exception 'Unknown ledger action';
  end case;
end;
$$;
revoke all on function public.autocash_game_ledger_v1(text, jsonb) from public, anon, authenticated;
grant execute on function public.autocash_game_ledger_v1(text, jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
