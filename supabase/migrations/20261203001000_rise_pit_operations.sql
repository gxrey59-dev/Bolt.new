begin;
create table autocash_game_private.pit_radio_devices(
  id uuid primary key, owner_id uuid not null,
  label text not null check(length(label) between 1 and 60),
  role text not null check(role in ('buyer','seller','verifier','scout','settlement')),
  paused boolean not null default false,
  max_queue integer not null default 12 check(max_queue between 1 and 64),
  max_quote integer not null default 100000 check(max_quote between 0 and 1000000),
  created_at timestamptz not null default now()
);
create table autocash_game_private.pit_radio_jobs(
  id uuid primary key default gen_random_uuid(), owner_id uuid not null, buyer_id uuid not null, key uuid not null,
  seller_id uuid not null references autocash_game_private.pit_radio_devices(id),
  verifier_id uuid not null references autocash_game_private.pit_radio_devices(id),
  price_minor integer not null check(price_minor between 0 and 1000000),
  asset text not null check(asset='USDC'), deadline timestamptz not null, terms jsonb not null,
  terms_hash text not null check(terms_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'proposed' check(state in ('proposed','queued','leased','delivered','verified','failed','disputed')),
  lease_token uuid, lease_until timestamptz,
  attempts integer not null default 0 check(attempts between 0 and 2),
  result jsonb, retained integer, required integer not null check(required between 1 and 3),
  created_at timestamptz not null default now(), finished_at timestamptz,
  unique(owner_id,buyer_id,key),
  check(seller_id<>verifier_id and buyer_id<>seller_id and buyer_id<>verifier_id)
);
create index pit_radio_queue on autocash_game_private.pit_radio_jobs(owner_id,seller_id,state,deadline);
create index pit_radio_recent_jobs on autocash_game_private.pit_radio_jobs(owner_id,created_at desc);
create table autocash_game_private.pit_radio_messages(
  id bigint generated always as identity primary key,
  owner_id uuid not null, job_id uuid not null references autocash_game_private.pit_radio_jobs(id), speaker uuid not null,
  kind text not null, payload jsonb not null, previous_hash text, hash text not null, created_at timestamptz not null default now()
);
create index pit_radio_job_messages on autocash_game_private.pit_radio_messages(job_id,id desc);
create table autocash_game_private.pit_radio_alerts(
  id bigint generated always as identity primary key,
  owner_id uuid not null, job_id uuid references autocash_game_private.pit_radio_jobs(id),
  kind text not null, message text not null, created_at timestamptz not null default now(), acknowledged_at timestamptz
);
create index pit_radio_recent_alerts on autocash_game_private.pit_radio_alerts(owner_id,created_at desc);
alter table autocash_game_private.pit_radio_devices enable row level security;
alter table autocash_game_private.pit_radio_jobs enable row level security;
alter table autocash_game_private.pit_radio_messages enable row level security;
alter table autocash_game_private.pit_radio_alerts enable row level security;
revoke all on autocash_game_private.pit_radio_devices,autocash_game_private.pit_radio_jobs,autocash_game_private.pit_radio_messages,autocash_game_private.pit_radio_alerts from public,anon,authenticated;

create function autocash_game_private.pit_radio_hash(value jsonb)
returns text language sql immutable set search_path='' as $$
 select encode(sha256(convert_to(value::text,'UTF8')),'hex')
$$;
create function autocash_game_private.pit_radio_note(own uuid, job uuid, who uuid, label text, data jsonb)
returns void language plpgsql set search_path='' as $$
declare prior text;
begin
  select hash into prior from autocash_game_private.pit_radio_messages where job_id=job order by id desc limit 1;
  insert into autocash_game_private.pit_radio_messages(owner_id,job_id,speaker,kind,payload,previous_hash,hash)
  values(own,job,who,label,data,prior,autocash_game_private.pit_radio_hash(jsonb_build_object('job',job,'speaker',who,'kind',label,'payload',data,'previousHash',prior)));
end $$;

create function autocash_game_private.pit_radio_report(input jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare side text;
        report jsonb;
begin
  if jsonb_typeof(input) is distinct from 'object' then raise exception 'Invalid reconciliation input'; end if;
  foreach side in array array['expected','actual'] loop
    if jsonb_typeof(input->side) is distinct from 'array' then raise exception 'Expected two reconciliation lists'; end if;
    if jsonb_array_length(input->side)>100 or exists (
      select 1 from jsonb_array_elements(input->side) e
      where jsonb_typeof(e) is distinct from 'object' or jsonb_typeof(e->'id') is distinct from 'string'
        or jsonb_typeof(e->'amountMinor') is distinct from 'string'
        or coalesce(e->>'id','') !~ '^[A-Za-z0-9_.:-]{1,80}$'
        or coalesce(e->>'amountMinor','') !~ '^-?(0|[1-9][0-9]{0,14})$'
    ) or exists (select 1 from jsonb_array_elements(input->side) e group by e->>'id' having count(*)>1)
    then raise exception 'Invalid reconciliation rows'; end if;
  end loop;
  if jsonb_array_length(input->'expected')+jsonb_array_length(input->'actual')=0 then
    raise exception 'At least one reconciliation row is required';
  end if;
  with e as (select v->>'id' id,(v->>'amountMinor')::numeric n from jsonb_array_elements(input->'expected') v),
  a as (select v->>'id' id,(v->>'amountMinor')::numeric n from jsonb_array_elements(input->'actual') v),
  all_rows as (
    select coalesce(e.id,a.id) id, e.n e, a.n a,
    case when e.id is null then 'unexpected' when a.id is null then 'missing' when e.n=a.n then 'matched' else 'different' end state
    from e full join a on e.id=a.id
  )
  select jsonb_build_object('version',1,'entries',jsonb_agg(jsonb_build_object('id',r.id,'expectedMinor',r.e::text,'actualMinor',r.a::text,'status',r.state) order by r.id collate "C"),
    'expectedCount',count(r.e),'actualCount',count(r.a),'matchedCount',count(*) filter(where r.state='matched'),
    'actualMinusExpectedMinor',(coalesce(sum(r.a),0)-coalesce(sum(r.e),0))::text)
  into report from all_rows r;
  return report;
end $$;

create function autocash_game_private.pit_radio_job_wire(j autocash_game_private.pit_radio_jobs)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',j.id,'state',j.state,'sellerId',j.seller_id,'verifierId',j.verifier_id,'buyerId',j.buyer_id,
    'priceMinor',j.price_minor,'asset',j.asset,'deadline',j.deadline,'termsHash',j.terms_hash,'retained',j.retained,
    'required',j.required,'createdAt',j.created_at,'attempts',j.attempts,'finishedAt',j.finished_at)
$$;

create function public.rise_pit_operations(a text, actor uuid, x jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  operator boolean;
  own uuid;
  device autocash_game_private.pit_radio_devices%rowtype;
  seller autocash_game_private.pit_radio_devices%rowtype;
  verifier autocash_game_private.pit_radio_devices%rowtype;
  j autocash_game_private.pit_radio_jobs%rowtype;
  abandoned autocash_game_private.pit_radio_jobs%rowtype;
  terms jsonb;
  expected jsonb;
  checks jsonb;
  label text;
  quote integer;
  closes timestamptz;
  job uuid;
  command_key uuid;
  kept integer;
  passed boolean;
  current_timepoint timestamptz := statement_timestamp();
begin
  if actor is null or jsonb_typeof(x) is distinct from 'object' or pg_column_size(x)>65536 then
    return '{"status":400,"error":"Invalid radio request"}'::jsonb;
  end if;
  operator := exists(select 1 from public.app_operators where user_id=actor);
  if operator then own:=actor;
  else
    select * into device from autocash_game_private.pit_radio_devices where id=actor;
    if not found or device.paused then return '{"status":403,"error":"Radio device not assigned or paused"}'::jsonb; end if;
    own:=device.owner_id;
    if not exists(select 1 from public.app_operators where user_id=own) then
      return '{"status":403,"error":"Radio device no longer has an active operator"}'::jsonb;
    end if;
  end if;
  if x ? 'ownerId' and (x->>'ownerId') is distinct from own::text then
    return '{"status":403,"error":"Wrong radio workspace"}'::jsonb;
  end if;

  if a='snapshot' then
    if not operator then return '{"status":403,"error":"Operator snapshot only"}'::jsonb; end if;
    return jsonb_build_object(
      'roles',(select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'label',d.label,'role',d.role,'paused',d.paused,'maxQueue',d.max_queue,'maxQuoteMinor',d.max_quote) order by d.role,d.label),'[]') from autocash_game_private.pit_radio_devices d where owner_id=own),
      'jobs',(select coalesce(jsonb_agg(autocash_game_private.pit_radio_job_wire(q) order by q.created_at desc),'[]') from (select * from autocash_game_private.pit_radio_jobs where owner_id=own order by created_at desc,id limit 25) q),
      'alerts',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'jobId',r.job_id,'kind',r.kind,'message',r.message,'createdAt',r.created_at,'acknowledgedAt',r.acknowledged_at) order by r.id desc),'[]') from (select * from autocash_game_private.pit_radio_alerts where owner_id=own order by (acknowledged_at is null) desc,id desc limit 30) r),
      'messages',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'jobId',m.job_id,'speaker',m.speaker,'kind',m.kind,'payload',m.payload,'hash',m.hash,'previousHash',m.previous_hash,'createdAt',m.created_at) order by m.id desc),'[]')
        from (select * from autocash_game_private.pit_radio_messages where owner_id=own order by id desc limit 30) m),
      'stats',(select jsonb_build_object('verified',count(*) filter(where q.state='verified'),'failed',count(*) filter(where q.state='failed'),'disputed',count(*) filter(where q.state='disputed'),
        'constraintsRetained',coalesce(sum(q.retained),0),'constraintsRequired',coalesce(sum(q.required) filter(where q.retained is not null),0))
        from autocash_game_private.pit_radio_jobs q where owner_id=own)
    );
  end if;

  perform pg_advisory_xact_lock(hashtextextended(own::text,191402));
  -- Pause changes are serialized with all subsequent work by owner.
  if not operator then
    select * into device from autocash_game_private.pit_radio_devices where id=actor and owner_id=own;
    if not found or device.paused then return '{"status":403,"error":"Radio device not assigned or paused"}'::jsonb; end if;
  end if;
  if a='assign' then
    if not operator then return '{"status":403,"error":"Operator assignment only"}'::jsonb; end if;
    if coalesce(x->>'label','') !~ '^.{1,60}$' or coalesce(x->>'role','') not in ('buyer','seller','verifier','scout','settlement') then
      return '{"status":400,"error":"Invalid device label or role"}'::jsonb;
    end if;
    if exists(select 1 from public.app_operators where user_id=(x->>'userId')::uuid) then
      return '{"status":409,"error":"Operator principals cannot be used as agent devices"}'::jsonb;
    end if;
    if (select count(*) from autocash_game_private.pit_radio_devices where owner_id=own)>=64 then
      return '{"status":429,"error":"Device limit reached"}'::jsonb;
    end if;
    insert into autocash_game_private.pit_radio_devices(id,owner_id,label,role,max_queue,max_quote)
      values((x->>'userId')::uuid,own,x->>'label',x->>'role',coalesce((x->>'maxQueue')::int,12),coalesce((x->>'maxQuoteMinor')::int,100000))
      on conflict do nothing returning * into device;
    if not found then return '{"status":409,"error":"Principal already assigned"}'::jsonb; end if;
    return jsonb_build_object('id',device.id,'role',device.role);
  elsif a in ('pause','resume') then
    if not operator then return '{"status":403,"error":"Operator fleet control only"}'::jsonb; end if;
    update autocash_game_private.pit_radio_devices set paused=a='pause' where id=(x->>'deviceId')::uuid and owner_id=own;
    if not found then return '{"status":404,"error":"Device not found"}'::jsonb; end if;
    return jsonb_build_object('paused',a='pause');
  elsif a='ack_alert' then
    if not operator then return '{"status":403,"error":"Operator paging inbox only"}'::jsonb; end if;
    update autocash_game_private.pit_radio_alerts set acknowledged_at=coalesce(acknowledged_at,current_timepoint) where id=(x->>'alertId')::bigint and owner_id=own;
    if not found then return '{"status":404,"error":"Alert not found"}'::jsonb; end if;
    return '{"ok":true}'::jsonb;
  elsif a='propose' then
    if not operator and device.role<>'buyer' then return '{"status":403,"error":"Buyer may propose"}'::jsonb; end if;
    command_key:=(x->>'key')::uuid;
    if command_key is null or x->>'asset' is distinct from 'USDC' then return '{"status":400,"error":"Job needs a UUID key and USDC quote"}'::jsonb; end if;
    quote:=(x->>'priceMinor')::int;
    closes:=(x->>'deadline')::timestamptz;
    checks:=x->'constraints';
    if jsonb_typeof(checks) is distinct from 'array' then return '{"status":400,"error":"Constraint list required"}'::jsonb; end if;
    if jsonb_array_length(checks) not between 1 and 3 or exists (
      select 1 from jsonb_array_elements(checks) c where c not in ('"exact_reconciliation"'::jsonb,'"all_ids"'::jsonb,'"fixed_amount"'::jsonb)
    ) or (select count(distinct c) from jsonb_array_elements(checks) c) <> jsonb_array_length(checks) then
      return '{"status":400,"error":"Unknown or duplicate constraint"}'::jsonb;
    end if;
    if quote is null or quote<0 or quote>1000000 or closes is null or closes='infinity'::timestamptz then
      return '{"status":400,"error":"Invalid price or deadline"}'::jsonb;
    end if;
    terms:=jsonb_build_object('buyerId',actor,'sellerId',(x->>'sellerId')::uuid,'verifierId',(x->>'verifierId')::uuid,
        'priceMinor',quote,'asset','USDC','deadline',closes,'input',x->'input','constraints',checks);
    select * into j from autocash_game_private.pit_radio_jobs where owner_id=own and buyer_id=actor and key=command_key;
    if found then
      if j.terms is distinct from terms then return '{"status":409,"error":"Idempotency key belongs to different terms"}'::jsonb; end if;
      return autocash_game_private.pit_radio_job_wire(j);
    end if;
    if closes<=current_timepoint or closes>current_timepoint+interval '24 hours' then return '{"status":400,"error":"Deadline must fall within the next 24 hours"}'::jsonb; end if;
    select * into seller from autocash_game_private.pit_radio_devices where id=(x->>'sellerId')::uuid and owner_id=own and role='seller' and not paused;
    if not found then return '{"status":400,"error":"Active assigned seller required"}'::jsonb; end if;
    select * into verifier from autocash_game_private.pit_radio_devices where id=(x->>'verifierId')::uuid and owner_id=own and role='verifier' and not paused;
    if not found then return '{"status":400,"error":"Active assigned verifier required"}'::jsonb; end if;
    if not operator and quote>device.max_quote then
      if not exists (select 1 from autocash_game_private.pit_radio_alerts where owner_id=own and kind='quote_cap' and created_at>current_timepoint-interval '1 minute') then
        insert into autocash_game_private.pit_radio_alerts(owner_id,kind,message) values(own,'quote_cap','A buyer quote exceeded its configured cap. No funds moved.');
      end if;
      return '{"status":403,"error":"Buyer quote cap exceeded"}'::jsonb;
    end if;
    if (select count(*) from autocash_game_private.pit_radio_jobs where owner_id=own and deadline>current_timepoint and state in ('proposed','queued','leased','delivered'))>=256
      or (select count(*) from autocash_game_private.pit_radio_jobs where owner_id=own and seller_id=seller.id and deadline>current_timepoint and state in ('proposed','queued','leased','delivered'))>=seller.max_queue
      or (select count(*) from autocash_game_private.pit_radio_jobs where owner_id=own and buyer_id=actor and created_at>current_timepoint-interval '1 minute')>=30 then
      return '{"status":429,"error":"Queue backpressure; retry after capacity opens"}'::jsonb;
    end if;
    begin
      perform autocash_game_private.pit_radio_report(terms->'input');
    exception when raise_exception then
      return jsonb_build_object('status',400,'error',sqlerrm);
    end;
    insert into autocash_game_private.pit_radio_jobs(owner_id,buyer_id,key,seller_id,verifier_id,price_minor,asset,deadline,terms,terms_hash,required)
    values(own,actor,command_key,seller.id,verifier.id,quote,'USDC',closes,terms,autocash_game_private.pit_radio_hash(terms),jsonb_array_length(checks)) returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'propose',jsonb_build_object('termsHash',j.terms_hash,'constraints',checks,'priceMinor',quote,'deadline',closes));
    return autocash_game_private.pit_radio_job_wire(j);
  elsif a='pull' then
    if operator or device.role<>'seller' then return '{"status":403,"error":"Assigned seller may pull"}'::jsonb; end if;
    for abandoned in
      select * from autocash_game_private.pit_radio_jobs
      where owner_id=own and seller_id=actor and state in ('proposed','queued','leased')
        and (deadline<=current_timepoint or (state='leased' and lease_until<=current_timepoint and attempts>=2))
      order by deadline limit 12 for update
    loop
      update autocash_game_private.pit_radio_jobs set state='failed',finished_at=current_timepoint,lease_token=null,lease_until=null where id=abandoned.id;
      perform autocash_game_private.pit_radio_note(own,abandoned.id,actor,'timed_out','{}');
      insert into autocash_game_private.pit_radio_alerts(owner_id,job_id,kind,message) values(own,abandoned.id,'job_timeout','Job expired or the seller used both leases.');
    end loop;
    if exists (select 1 from autocash_game_private.pit_radio_jobs where owner_id=own and seller_id=actor and state='leased' and lease_until>current_timepoint) then
      return '{"job":null,"reason":"seller_has_active_lease"}'::jsonb;
    end if;
    select * into j from autocash_game_private.pit_radio_jobs where owner_id=own and seller_id=actor and deadline>current_timepoint and (
      state='queued' or (state='leased' and lease_until<=current_timepoint and attempts<2))
      order by deadline,id limit 1 for update skip locked;
    if not found then return '{"job":null}'::jsonb; end if;
    update autocash_game_private.pit_radio_jobs set state='leased', lease_token=gen_random_uuid(),
      lease_until=least(current_timepoint+interval '45 seconds',j.deadline),attempts=j.attempts+1
      where id=j.id returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'lease',jsonb_build_object('attempt',j.attempts,'leaseUntil',j.lease_until));
    return jsonb_build_object('job',autocash_game_private.pit_radio_job_wire(j)||jsonb_build_object('leaseToken',j.lease_token,'leaseUntil',j.lease_until,'terms',j.terms));
  end if;

  job:=(x->>'jobId')::uuid;
  select * into j from autocash_game_private.pit_radio_jobs where id=job and owner_id=own for update;
  if not found or (not operator and actor not in (j.buyer_id,j.seller_id,j.verifier_id)) then
    return '{"status":404,"error":"Job not found"}'::jsonb;
  end if;
  if a='detail' then
    return autocash_game_private.pit_radio_job_wire(j)||jsonb_build_object('terms',j.terms,'result',j.result,
      'messages',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'speaker',m.speaker,'kind',m.kind,'payload',m.payload,'hash',m.hash,'previousHash',m.previous_hash,'createdAt',m.created_at) order by m.id),'[]') from autocash_game_private.pit_radio_messages m where m.job_id=j.id));
  elsif a='message' then
    label:=btrim(coalesce(x->>'message',''));
    if length(label) not between 1 and 500 then return '{"status":400,"error":"Message must be 1–500 characters"}'::jsonb; end if;
    if (select count(*) from autocash_game_private.pit_radio_messages where job_id=j.id and kind='message')>=50 then
      return '{"status":429,"error":"Job message limit reached"}'::jsonb;
    end if;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'message',jsonb_build_object('text',label));
    return '{"ok":true}'::jsonb;
  elsif a='accept' then
    if actor<>j.seller_id then return '{"status":403,"error":"Assigned seller may accept"}'::jsonb; end if;
    if x->>'termsHash' is distinct from j.terms_hash then return '{"status":409,"error":"Terms hash mismatch"}'::jsonb; end if;
    if j.state<>'proposed' then 
      if j.state in ('queued','leased','delivered','verified') then return autocash_game_private.pit_radio_job_wire(j); end if;
      return '{"status":409,"error":"Job not open for acceptance"}'::jsonb;
    end if;
    if j.deadline<=current_timepoint then return '{"status":409,"error":"Job deadline expired"}'::jsonb; end if;
    update autocash_game_private.pit_radio_jobs set state='queued' where id=j.id returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'accept',jsonb_build_object('termsHash',j.terms_hash));
  elsif a='deliver' then
    if actor<>j.seller_id then return '{"status":403,"error":"Assigned seller may deliver"}'::jsonb; end if;
    if (x->>'leaseToken')::uuid is distinct from j.lease_token then return '{"status":409,"error":"Invalid or stale seller lease"}'::jsonb; end if;
    if j.state in ('delivered','verified','failed','disputed') and j.result is not null and (x->'result')=j.result then return autocash_game_private.pit_radio_job_wire(j); end if;
    if j.state<>'leased' or j.lease_until<=current_timepoint then return '{"status":409,"error":"Seller lease expired or result changed"}'::jsonb; end if;
    if jsonb_typeof(x->'result') is distinct from 'object' or pg_column_size(x->'result')>40000 then
      return '{"status":400,"error":"Invalid job result"}'::jsonb;
    end if;
    update autocash_game_private.pit_radio_jobs set state='delivered',result=x->'result' where id=j.id returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'deliver',jsonb_build_object('resultHash',autocash_game_private.pit_radio_hash(j.result)));
  elsif a='verify' then
    if actor<>j.verifier_id then return '{"status":403,"error":"Assigned independent verifier may verify"}'::jsonb; end if;
    if j.state in ('verified','failed') and j.retained is not null then return autocash_game_private.pit_radio_job_wire(j); end if;
    if j.state<>'delivered' then return '{"status":409,"error":"Verified work must first be delivered"}'::jsonb; end if;
    expected:=autocash_game_private.pit_radio_report(j.terms->'input');
    passed:=expected=j.result;
    select count(*) into kept from jsonb_array_elements_text(j.terms->'constraints') c
      where (c='exact_reconciliation' and passed)
        or (c='all_ids' and (expected->'entries')=(j.result->'entries') and (expected->'expectedCount')=(j.result->'expectedCount') and (expected->'actualCount')=(j.result->'actualCount'))
        or (c='fixed_amount' and (expected->'actualMinusExpectedMinor')=(j.result->'actualMinusExpectedMinor'));
    update autocash_game_private.pit_radio_jobs set state=case when passed and kept=required then 'verified' else 'failed' end,
      retained=kept,finished_at=current_timepoint where id=j.id returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'verify',jsonb_build_object('state',j.state,'termsHash',j.terms_hash,'retained',kept,'required',j.required));
    if j.state='failed' then
      insert into autocash_game_private.pit_radio_alerts(owner_id,job_id,kind,message) values(own,j.id,'verification_failed','Independent reconciliation check failed. No payment was released.');
    end if;
  elsif a='dispute' then
    if not operator and actor<>j.buyer_id then return '{"status":403,"error":"Buyer or operator may dispute"}'::jsonb; end if;
    if j.state='disputed' then return autocash_game_private.pit_radio_job_wire(j); end if;
    if j.state not in ('delivered','verified','failed') then return '{"status":409,"error":"Only delivered or terminal jobs may be disputed"}'::jsonb; end if;
    label:=btrim(coalesce(x->>'message',''));
    if length(label) not between 1 and 500 then return '{"status":400,"error":"Dispute reason must be 1–500 characters"}'::jsonb; end if;
    update autocash_game_private.pit_radio_jobs set state='disputed' where id=j.id returning * into j;
    perform autocash_game_private.pit_radio_note(own,j.id,actor,'dispute',jsonb_build_object('reason',label));
    insert into autocash_game_private.pit_radio_alerts(owner_id,job_id,kind,message) values(own,j.id,'dispute','Dispute opened. Operator review required; no escrow is enabled.');
  else
    return '{"status":400,"error":"Unknown radio operation"}'::jsonb;
  end if;
  return autocash_game_private.pit_radio_job_wire(j);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range or check_violation or not_null_violation then
  return '{"status":400,"error":"Invalid radio fields"}'::jsonb;
end $$;

revoke execute on function autocash_game_private.pit_radio_hash(jsonb),autocash_game_private.pit_radio_note(uuid,uuid,uuid,text,jsonb),autocash_game_private.pit_radio_report(jsonb),autocash_game_private.pit_radio_job_wire(autocash_game_private.pit_radio_jobs) from public,anon,authenticated;
revoke all on function public.rise_pit_operations(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.rise_pit_operations(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
