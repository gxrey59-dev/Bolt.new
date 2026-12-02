begin;
create table autocash_game_private.wallet_intent_executors(
  action text primary key check(action in ('prepare_sign_exact_x402','sign_wallet_signin','trade_spot','transfer_base_usdc')),
  live boolean not null default false
);
insert into autocash_game_private.wallet_intent_executors(action) 
values('prepare_sign_exact_x402'),('sign_wallet_signin'),('trade_spot'),('transfer_base_usdc');

create table autocash_game_private.wallet_intent_accounts(
  owner_id uuid not null, project_key text not null check(project_key ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  id uuid not null, kind text not null check(kind in ('base_wallet','binance_us_spot')),
  locator text not null,
  ownership_verified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(owner_id,project_key,id),
  unique(owner_id,project_key,kind,locator)
);
-- An unverified registration cannot reserve a globally shared wallet address.
create unique index wallet_verified_locator on autocash_game_private.wallet_intent_accounts(kind,locator)
  where ownership_verified_at is not null;

create table autocash_game_private.wallet_intent_policies(
  owner_id uuid not null, project_key text not null, account_id uuid not null,
  action text not null references autocash_game_private.wallet_intent_executors(action),
  mode text not null check(mode in ('manual','approval','capped_auto')),
  daily_cap_minor bigint check(daily_cap_minor>0),
  targets text[] not null default '{}'::text[],
  revision bigint not null default 1, changed_at timestamptz not null default now(),
  primary key(owner_id,project_key,account_id,action),
  foreign key(owner_id,project_key,account_id) references autocash_game_private.wallet_intent_accounts(owner_id,project_key,id),
  check(mode<>'capped_auto' or (daily_cap_minor is not null and cardinality(targets)>0)),
  check(action<>'sign_wallet_signin' or (mode<>'capped_auto' and daily_cap_minor is null and cardinality(targets)>0))
);

create table autocash_game_private.wallet_intents(
  owner_id uuid not null, project_key text not null, account_id uuid not null,
  id uuid not null default gen_random_uuid(), request_key uuid not null,
  action text not null, mode text not null check(mode in ('manual','approval','capped_auto')),
  policy_revision bigint not null, target text not null, asset_code text not null,
  amount_minor bigint not null check((action='sign_wallet_signin' and amount_minor=0) or (action<>'sign_wallet_signin' and amount_minor>0)), payload jsonb not null,
  digest text not null check(digest ~ '^[0-9a-f]{64}$'),
  state text not null check(state in ('manual_required','pending_approval','approved','auto_ready','rejected','claimed','ambiguous','settled','failed')),
  claimed_at timestamptz, expires_at timestamptz not null, execution_token uuid, evidence_id text,
  actual_minor bigint check(actual_minor>=0 and actual_minor<=amount_minor),
  created_at timestamptz not null default now(), completed_at timestamptz,
  primary key(owner_id,project_key,id), unique(owner_id,project_key,request_key),
  foreign key(owner_id,project_key,account_id,action) references autocash_game_private.wallet_intent_policies(owner_id,project_key,account_id,action),
  check((state='settled')=(actual_minor is not null))
);
create index wallet_intents_budget on autocash_game_private.wallet_intents(owner_id,project_key,account_id,action,state,completed_at);
create unique index wallet_intents_evidence on autocash_game_private.wallet_intents(action,evidence_id) where state='settled' and evidence_id is not null;

alter table autocash_game_private.wallet_intent_executors enable row level security;
alter table autocash_game_private.wallet_intent_accounts enable row level security;
alter table autocash_game_private.wallet_intent_policies enable row level security;
alter table autocash_game_private.wallet_intents enable row level security;
revoke all on autocash_game_private.wallet_intent_executors,autocash_game_private.wallet_intent_accounts,autocash_game_private.wallet_intent_policies,autocash_game_private.wallet_intents from public,anon,authenticated,service_role;

create function autocash_game_private.wallet_intent_wire(j autocash_game_private.wallet_intents)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id',j.id,'key',j.request_key,'accountId',j.account_id,'action',j.action,'mode',j.mode,
    'target',j.target,'assetCode',j.asset_code,'amountMinor',j.amount_minor::text,'payload',j.payload,'digest',j.digest,
    'state',j.state,'expiresAt',j.expires_at,'createdAt',j.created_at,'claimedAt',j.claimed_at,
    'completedAt',j.completed_at,'actualMinor',j.actual_minor::text,'evidenceId',j.evidence_id)
$$;

create function public.rise_wallet_intents(a text, actor uuid, x jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  project text;
  account_uuid uuid;
  request_uuid uuid;
  action_name text;
  account_kind text;
  account_locator text;
  value text;
  era timestamptz := statement_timestamp();
  day_start timestamptz := date_trunc('day',statement_timestamp(),'UTC');
  amount bigint;
  cap bigint;
  targets_list text[];
  destination text;
  asset text;
  chosen_mode text;
  params jsonb;
  canonical jsonb;
  fingerprint text;
  executor_on boolean;
  policy autocash_game_private.wallet_intent_policies%rowtype;
  account autocash_game_private.wallet_intent_accounts%rowtype;
  entry autocash_game_private.wallet_intents%rowtype;
  aggregate_reserved numeric;
  evidence text;
  amount_actual bigint;
  outcome text;
begin
  if actor is null or not exists(select 1 from public.app_operators where user_id=actor) then
    return '{"status":403,"error":"Operator access required"}'::jsonb;
  end if;
  if jsonb_typeof(x) is distinct from 'object' or pg_column_size(x)>22000 then return '{"status":400,"error":"Invalid intent request"}'::jsonb; end if;
  project:=x->>'projectKey';
  if coalesce(project,'') !~ '^[a-z0-9][a-z0-9-]{0,63}$' then return '{"status":400,"error":"Invalid project key"}'::jsonb; end if;

  if a='snapshot' then
    return jsonb_build_object(
      'executors',(select coalesce(jsonb_object_agg(action,live),'{}') from autocash_game_private.wallet_intent_executors),
      'accounts',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'kind',q.kind,'locator',q.locator,'ownershipVerified',q.ownership_verified_at is not null) order by q.created_at desc),'[]')
        from (select * from autocash_game_private.wallet_intent_accounts where owner_id=actor and project_key=project order by created_at desc limit 20) q),
      'policies',(select coalesce(jsonb_agg(jsonb_build_object('accountId',q.account_id,'action',q.action,'mode',q.mode,'capMinor',q.daily_cap_minor::text,'allowedTargets',q.targets,'revision',q.revision)),'[]')
        from autocash_game_private.wallet_intent_policies q where q.owner_id=actor and q.project_key=project),
      'intents',(select coalesce(jsonb_agg(autocash_game_private.wallet_intent_wire(q) order by q.created_at desc),'[]')
        from (select * from autocash_game_private.wallet_intents where owner_id=actor and project_key=project order by created_at desc limit 40) q)
    );
  end if;

  -- Every state change in a wallet workspace shares this transaction lock.
  perform pg_advisory_xact_lock(hashtextextended(actor::text||'/'||project,454228));
  if a='register_account' then
    account_uuid:=(x->>'accountId')::uuid;
    account_kind:=x->>'kind';
    account_locator:=lower(x->>'locator');
    if account_uuid is null or account_kind is null or (account_kind not in ('base_wallet','binance_us_spot'))
      or (account_kind='base_wallet' and coalesce(account_locator,'') !~ '^0x[0-9a-f]{40}$')
      or (account_kind='binance_us_spot' and coalesce(account_locator,'') !~ '^binance-us:account-[a-z0-9-]{3,24}$') then
        return '{"status":400,"error":"Invalid account locator"}'::jsonb;
    end if;
    if (select count(*) from autocash_game_private.wallet_intent_accounts where owner_id=actor and project_key=project)>=20 then
      return '{"status":429,"error":"Account limit reached"}'::jsonb;
    end if;
    insert into autocash_game_private.wallet_intent_accounts(owner_id,project_key,id,kind,locator)
      values(actor,project,account_uuid,account_kind,account_locator) on conflict do nothing;
    select * into account from autocash_game_private.wallet_intent_accounts
      where owner_id=actor and project_key=project and id=account_uuid;
    if not found or account.kind<>account_kind or account.locator<>account_locator then
      return '{"status":409,"error":"Account is already registered"}'::jsonb;
    end if;
    return jsonb_build_object('id',account.id,'kind',account.kind,'ownershipVerified',account.ownership_verified_at is not null);
  end if;

  if a in ('configure','request') then
    account_uuid:=(x->>'accountId')::uuid;
    action_name:=x->>'action';
    select * into account from autocash_game_private.wallet_intent_accounts where owner_id=actor and project_key=project and id=account_uuid;
    if not found then return '{"status":404,"error":"Account not found in this workspace"}'::jsonb; end if;
    if not exists (select 1 from autocash_game_private.wallet_intent_executors where action=action_name)
       or (account.kind='base_wallet' and action_name='trade_spot')
       or (account.kind='binance_us_spot' and action_name<>'trade_spot') then
      return '{"status":400,"error":"Action does not match this account rail"}'::jsonb;
    end if;
    if a='configure' then
      chosen_mode:=x->>'mode';
      if chosen_mode is null or chosen_mode not in ('manual','approval','capped_auto') then return '{"status":400,"error":"Invalid policy mode"}'::jsonb; end if;
      if x->>'capMinor' is not null then
        if jsonb_typeof(x->'capMinor') is distinct from 'string' or (x->>'capMinor') !~ '^[1-9][0-9]{0,14}$' then
          return '{"status":400,"error":"Capped policies need an explicit finite positive amount in minor units"}'::jsonb;
        end if;
        cap:=(x->>'capMinor')::bigint;
      end if;
      if jsonb_typeof(x->'allowedTargets') is distinct from 'array' or jsonb_array_length(x->'allowedTargets')>30 then
        return '{"status":400,"error":"Allowed targets must be a list of at most 30 strings"}'::jsonb;
      end if;
      if exists(select 1 from jsonb_array_elements(x->'allowedTargets') t where jsonb_typeof(t)<>'string') then
        return '{"status":400,"error":"Invalid allowed target"}'::jsonb;
      end if;
      select coalesce(array_agg(distinct lower(t) order by lower(t)),'{}') into targets_list from jsonb_array_elements_text(x->'allowedTargets') t;
      foreach value in array targets_list loop
        if (action_name='trade_spot' and value !~ '^[a-z0-9]{2,10}-usdt$')
           or (action_name='sign_wallet_signin' and (value !~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' or length(value)>253))
           or (action_name in ('prepare_sign_exact_x402','transfer_base_usdc') and value !~ '^0x[0-9a-f]{40}$') then return '{"status":400,"error":"Invalid policy target"}'::jsonb; end if;
      end loop;
      if action_name='sign_wallet_signin' and (chosen_mode='capped_auto' or cap is not null or cardinality(targets_list)=0) then
        return '{"status":400,"error":"Wallet sign-in requires manual or owner approval and a specific HTTPS origin"}'::jsonb;
      end if;
      if chosen_mode='capped_auto' and (cap is null or cardinality(targets_list)=0) then
        return '{"status":400,"error":"Automatic execution requires a finite positive daily cap and approved targets"}'::jsonb;
      end if;
      insert into autocash_game_private.wallet_intent_policies(owner_id,project_key,account_id,action,mode,daily_cap_minor,targets)
        values(actor,project,account_uuid,action_name,chosen_mode,cap,targets_list)
        on conflict(owner_id,project_key,account_id,action) do update set
        mode=excluded.mode,daily_cap_minor=excluded.daily_cap_minor,targets=excluded.targets,
        revision=autocash_game_private.wallet_intent_policies.revision+1,changed_at=era
        where (autocash_game_private.wallet_intent_policies.mode,autocash_game_private.wallet_intent_policies.daily_cap_minor,autocash_game_private.wallet_intent_policies.targets)
           is distinct from (excluded.mode,excluded.daily_cap_minor,excluded.targets);
      return '{"ok":true}'::jsonb;
    end if;

    request_uuid:=(x->>'key')::uuid;
    if request_uuid is null or jsonb_typeof(x->'amountMinor') is distinct from 'string'
       or (action_name='sign_wallet_signin' and x->>'amountMinor'<>'0')
       or (action_name<>'sign_wallet_signin' and coalesce(x->>'amountMinor','') !~ '^[1-9][0-9]{0,14}$')
       or jsonb_typeof(x->'payload') is distinct from 'object' then
      return '{"status":400,"error":"Request needs an idempotency UUID, exact integer amount, and payload"}'::jsonb;
    end if;
    amount:=(x->>'amountMinor')::bigint;
    params:=x->'payload';
    if action_name='sign_wallet_signin' then
      destination:=lower(params->>'origin');
      asset:='NONE';
      if coalesce(destination,'') !~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
         or length(destination)>253 or coalesce(params->>'nonce','') !~ '^[A-Za-z0-9]{8,64}$'
         or (params-'origin'-'nonce') <> '{}'::jsonb then
        return '{"status":400,"error":"Valid HTTPS origin and sign-in nonce required; raw signing messages are not accepted"}'::jsonb;
      end if;
      canonical:=jsonb_build_object('origin',destination,'nonce',params->>'nonce','network','eip155:8453','from',account.locator);
    elsif action_name='trade_spot' then
      destination:=lower(params->>'symbol');
      asset:='USDT';
      if coalesce(destination,'') !~ '^[a-z0-9]{2,10}-usdt$' or coalesce(params->>'side','') not in ('buy','sell')
         or (params-'symbol'-'side'-'limitPriceMinor'-'quantityMinor') <> '{}'::jsonb
         or jsonb_typeof(params->'limitPriceMinor') is distinct from 'string'
         or coalesce(params->>'limitPriceMinor','') !~ '^[1-9][0-9]{0,14}$'
         or jsonb_typeof(params->'quantityMinor') is distinct from 'string'
         or coalesce(params->>'quantityMinor','') !~ '^[1-9][0-9]{0,14}$' then
        return '{"status":400,"error":"Trade needs exact symbol, side, limit price and quantity; market orders are not accepted"}'::jsonb;
      end if;
      -- quantity and price use six-decimal units. Reject a quote that understates exposure.
      if amount::numeric <> ceil(((params->>'limitPriceMinor')::numeric*(params->>'quantityMinor')::numeric)/1000000) then
        return '{"status":400,"error":"Trade quote does not match worst-case notional at the supplied limit"}'::jsonb;
      end if;
      canonical:=jsonb_build_object('symbol',destination,'side',params->>'side','limitPriceMinor',params->>'limitPriceMinor','quantityMinor',params->>'quantityMinor');
    else
      destination:=lower(params->>'to');
      asset:='USDC';
      if coalesce(destination,'') !~ '^0x[0-9a-f]{40}$' or destination in (account.locator,'0x0000000000000000000000000000000000000000') then
        return '{"status":400,"error":"A valid exact receiving address is required"}'::jsonb;
      end if;
      canonical:=jsonb_build_object('network','eip155:8453','asset','0x833589fcd6edb6e08f4c7c32d4f71b54bda02913','from',account.locator,'to',destination);
      if action_name='prepare_sign_exact_x402' then
        if coalesce(params->>'resource','') !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]?#]*)?$'
          or length(params->>'resource')>2048 or coalesce(params->>'requestHash','') !~ '^[0-9a-f]{64}$'
          or (params-'to'-'resource'-'requestHash') <> '{}'::jsonb then
          return '{"status":400,"error":"x402 needs an HTTPS resource and exact request digest, never a signature or key"}'::jsonb;
        end if;
        canonical:=canonical||jsonb_build_object('resource',params->>'resource','requestHash',params->>'requestHash');
      elsif (params-'to') <> '{}'::jsonb then
        return '{"status":400,"error":"Unexpected transfer fields"}'::jsonb;
      end if;
    end if;
    fingerprint:=encode(sha256(convert_to(jsonb_build_object('project',project,'account',account.id,'action',action_name,
      'asset',asset,'amountMinor',amount::text,'payload',canonical)::text,'UTF8')),'hex');
    select * into entry from autocash_game_private.wallet_intents where owner_id=actor and project_key=project and request_key=request_uuid;
    if found then
      if entry.digest<>fingerprint then return '{"status":409,"error":"Idempotency key belongs to a different exact request"}'::jsonb; end if;
      return autocash_game_private.wallet_intent_wire(entry);
    end if;
    select * into policy from autocash_game_private.wallet_intent_policies where owner_id=actor and project_key=project and account_id=account_uuid and action=action_name;
    if not found then return '{"status":409,"error":"No explicit policy for this account and action"}'::jsonb; end if;
    if (cardinality(policy.targets)>0 or policy.mode='capped_auto') and not(destination=any(policy.targets)) then
      return '{"status":403,"error":"Target is not approved by policy"}'::jsonb;
    end if;
    if policy.daily_cap_minor is not null and amount>policy.daily_cap_minor then
      return '{"status":409,"error":"Request exceeds the policy cap"}'::jsonb;
    end if;
    if (select count(*) from autocash_game_private.wallet_intents where owner_id=actor and project_key=project and created_at>era-interval '1 minute')>=20 then
      return '{"status":429,"error":"Intent rate limit"}'::jsonb;
    end if;
    insert into autocash_game_private.wallet_intents(owner_id,project_key,account_id,request_key,action,mode,policy_revision,target,
      asset_code,amount_minor,payload,digest,state,expires_at)
      values(actor,project,account_uuid,request_uuid,action_name,policy.mode,policy.revision,destination,asset,amount,canonical,fingerprint,
      case policy.mode when 'manual' then 'manual_required' when 'approval' then 'pending_approval' else 'auto_ready' end,era+interval '15 minutes')
      returning * into entry;
    return autocash_game_private.wallet_intent_wire(entry);
  end if;

  select * into entry from autocash_game_private.wallet_intents
    where owner_id=actor and project_key=project and id=(x->>'intentId')::uuid for update;
  if not found then return '{"status":404,"error":"Intent not found in this workspace"}'::jsonb; end if;
  if a in ('approve','reject','claim') and x->>'digest' is distinct from entry.digest then
    return '{"status":409,"error":"Exact intent digest required"}'::jsonb;
  end if;
  if a='approve' then
    if entry.state='approved' then return autocash_game_private.wallet_intent_wire(entry); end if;
    if entry.state<>'pending_approval' or entry.expires_at<=era then
      return '{"status":409,"error":"Intent not pending for approval or expired"}'::jsonb;
    end if;
    update autocash_game_private.wallet_intents set state='approved' where owner_id=actor and project_key=project and id=entry.id returning * into entry;
  elsif a='reject' then
    if entry.state='rejected' then return autocash_game_private.wallet_intent_wire(entry); end if;
    if entry.state not in ('manual_required','pending_approval','approved','auto_ready') then
      return '{"status":409,"error":"Submitted intents cannot be rejected or released through owner controls"}'::jsonb;
    end if;
    update autocash_game_private.wallet_intents set state='rejected',completed_at=era where owner_id=actor and project_key=project and id=entry.id returning * into entry;
  elsif a='claim' then
    select live into executor_on from autocash_game_private.wallet_intent_executors where action=entry.action for share;
    if executor_on is distinct from true then return '{"status":503,"error":"No live executor is configured"}'::jsonb; end if;
    if entry.state not in ('approved','auto_ready') or entry.expires_at<=era then
      return '{"status":409,"error":"Intent is not executable or has expired"}'::jsonb;
    end if;
    select * into account from autocash_game_private.wallet_intent_accounts where owner_id=actor and project_key=project and id=entry.account_id for share;
    if account.ownership_verified_at is null then return '{"status":403,"error":"Account ownership has not been independently verified"}'::jsonb; end if;
    select * into policy from autocash_game_private.wallet_intent_policies
      where owner_id=actor and project_key=project and account_id=entry.account_id and action=entry.action;
    if not found or policy.revision<>entry.policy_revision or policy.mode<>entry.mode then
      return '{"status":409,"error":"Policy changed; submit a fresh exact request"}'::jsonb;
    end if;
    if (policy.mode='capped_auto' or cardinality(policy.targets)>0) and not(entry.target=any(policy.targets)) then
      return '{"status":403,"error":"Target no longer approved"}'::jsonb;
    end if;
    if policy.daily_cap_minor is not null then
      -- All unresolved holds from previous days remain reserved. Shared USDC rails also
      -- count against the strictest applicable cap to avoid transfer/x402 double budgets.
      if entry.asset_code='USDC' then
        select min(p.daily_cap_minor) into cap from autocash_game_private.wallet_intent_policies p
          where p.owner_id=actor and p.project_key=project and p.account_id=entry.account_id
            and p.action in ('transfer_base_usdc','prepare_sign_exact_x402');
      else cap:=policy.daily_cap_minor;
      end if;
      select coalesce(sum(case when j.state in ('claimed','ambiguous') then j.amount_minor else j.actual_minor end),0)
        into aggregate_reserved from autocash_game_private.wallet_intents j
        where j.owner_id=actor and j.project_key=project and j.account_id=entry.account_id and j.asset_code=entry.asset_code
          and (j.state in ('claimed','ambiguous') or (j.state='settled' and j.completed_at>=day_start));
      if aggregate_reserved+entry.amount_minor>cap then return '{"status":409,"error":"Budget reserved or exhausted"}'::jsonb; end if;
    end if;
    update autocash_game_private.wallet_intents set state='claimed',claimed_at=era,execution_token=gen_random_uuid()
      where owner_id=actor and project_key=project and id=entry.id returning * into entry;
    return autocash_game_private.wallet_intent_wire(entry)||jsonb_build_object('executionToken',entry.execution_token);
  elsif a='finish' then
    if entry.execution_token is null or (x->>'executionToken')::uuid is distinct from entry.execution_token then
      return '{"status":403,"error":"Matching execution token required"}'::jsonb;
    end if;
    outcome:=x->>'outcome';
    evidence:=x->>'evidenceId';
    if outcome not in ('confirmed','definitive_failure','ambiguous') or outcome is null then
      return '{"status":400,"error":"Unknown execution outcome"}'::jsonb;
    end if;
    if (outcome<>'ambiguous' or evidence is not null) and coalesce(evidence,'') !~ '^[A-Za-z0-9_.:/-]{6,160}$' then
      return '{"status":400,"error":"Provider or chain evidence identifier required"}'::jsonb;
    end if;
    if outcome='confirmed' then
      if jsonb_typeof(x->'actualMinor') is distinct from 'string' or coalesce(x->>'actualMinor','') !~ '^(0|[1-9][0-9]{0,14})$'
         or (entry.action<>'sign_wallet_signin' and x->>'actualMinor'='0') then
        return '{"status":400,"error":"Exact verified execution amount required"}'::jsonb;
      end if;
      amount_actual:=(x->>'actualMinor')::bigint;
      -- Overfills are never silently accepted or used to release the reserve.
      if amount_actual>entry.amount_minor or (entry.action<>'trade_spot' and amount_actual<>entry.amount_minor) then
        outcome:='ambiguous'; amount_actual:=null;
      end if;
    end if;
    if entry.state in ('settled','failed') then
      if (entry.state='settled' and outcome='confirmed' and amount_actual=entry.actual_minor and evidence=entry.evidence_id)
         or (entry.state='failed' and outcome='definitive_failure' and evidence=entry.evidence_id) then
        return autocash_game_private.wallet_intent_wire(entry);
      end if;
      return '{"status":409,"error":"Execution already finished with a different outcome"}'::jsonb;
    end if;
    if entry.state not in ('claimed','ambiguous') then return '{"status":409,"error":"Intent was not claimed"}'::jsonb; end if;
    update autocash_game_private.wallet_intents set
      state=case outcome when 'confirmed' then 'settled' when 'definitive_failure' then 'failed' else 'ambiguous' end,
      evidence_id=coalesce(evidence,entry.evidence_id),actual_minor=amount_actual,
      completed_at=case when outcome='ambiguous' then null else era end
      where owner_id=actor and project_key=project and id=entry.id returning * into entry;
  else return '{"status":400,"error":"Unknown intent operation"}'::jsonb;
  end if;
  return autocash_game_private.wallet_intent_wire(entry);
exception
  when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value or check_violation or not_null_violation then
    return '{"status":400,"error":"Invalid intent fields"}'::jsonb;
  when unique_violation then
    return '{"status":409,"error":"Evidence or intent is already bound elsewhere"}'::jsonb;
end $$;

revoke execute on function autocash_game_private.wallet_intent_wire(autocash_game_private.wallet_intents) from public,anon,authenticated,service_role;
revoke all on function public.rise_wallet_intents(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.rise_wallet_intents(text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
