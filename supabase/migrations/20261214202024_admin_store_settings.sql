-- Centralise editable operational settings while keeping secrets and DNS outside the app database.
begin;

create table if not exists public.store_settings (
  id smallint primary key default 1 check (id = 1),
  checkout_enabled boolean not null default false,
  default_currency text not null default 'eur' check (default_currency = 'eur'),
  default_supplier_margin_bps integer not null default 3000 check (default_supplier_margin_bps between 0 and 9000),
  default_supplier_markup_cents integer not null default 0 check (default_supplier_markup_cents between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.store_settings (id) values (1) on conflict (id) do nothing;
alter table public.store_settings enable row level security;
revoke all on public.store_settings from anon, authenticated;

create table if not exists public.store_settings_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null references auth.users(id),
  action text not null check (action in ('save_store_settings','create_market','update_market','delete_market')),
  resource_id text not null,
  reason text not null check (char_length(reason) between 15 and 500),
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);
create index if not exists store_settings_audit_created_idx on public.store_settings_audit(created_at desc);
alter table public.store_settings_audit enable row level security;
revoke all on public.store_settings_audit from anon, authenticated;

create or replace function public.require_admin_settings_step_up()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not public.is_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if coalesce(auth.jwt()->>'aal', 'aal1') <> 'aal2' then
    raise exception 'admin_mfa_required' using errcode = '42501';
  end if;
  return actor;
end;
$$;
revoke all on function public.require_admin_settings_step_up() from public, anon, authenticated;

create or replace function public.admin_save_store_settings(
  p_checkout_enabled boolean,
  p_default_currency text,
  p_default_supplier_margin_bps integer,
  p_default_supplier_markup_cents integer,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid; before_row public.store_settings%rowtype; after_row public.store_settings%rowtype;
begin
  actor := public.require_admin_settings_step_up();
  if p_reason is null or char_length(btrim(p_reason)) not between 15 and 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if upper(coalesce(p_default_currency,'')) <> 'EUR' then
    raise exception 'currency_not_supported' using errcode = '22023';
  end if;
  if p_default_supplier_margin_bps not between 0 and 9000
     or p_default_supplier_markup_cents not between 0 and 100000000 then
    raise exception 'settings_out_of_range' using errcode = '22023';
  end if;
  select * into before_row from public.store_settings where id = 1 for update;
  update public.store_settings
     set checkout_enabled = coalesce(p_checkout_enabled,false),
         default_currency = 'eur',
         default_supplier_margin_bps = p_default_supplier_margin_bps,
         default_supplier_markup_cents = p_default_supplier_markup_cents,
         updated_at = now(), updated_by = actor
   where id = 1
   returning * into after_row;
  insert into public.store_settings_audit(actor_id,action,resource_id,reason,before_state,after_state)
  values (actor,'save_store_settings','1',btrim(p_reason),to_jsonb(before_row),to_jsonb(after_row));
end;
$$;

create or replace function public.admin_create_market(
  p_code text, p_name text, p_language text, p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid; after_row public.markets%rowtype;
begin
  actor := public.require_admin_settings_step_up();
  if p_reason is null or char_length(btrim(p_reason)) not between 15 and 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_code !~ '^[A-Z]{2}$' or p_name is null or char_length(btrim(p_name)) not between 2 and 100
     or coalesce(p_language,'') !~ '^[a-z]{2}(-[A-Z]{2})?$' then
    raise exception 'market_invalid' using errcode = '22023';
  end if;
  insert into public.markets(code,name,currency,language,sell_enabled,ship_enabled,
    digital_sell_enabled,physical_sell_enabled,tax_status,shipping_status,compliance_status,pricing_status,payment_status,updated_by)
  values (p_code,btrim(p_name),'eur',p_language,false,false,false,false,'pending','pending','pending','pending','pending',actor)
  returning * into after_row;
  insert into public.store_settings_audit(actor_id,action,resource_id,reason,before_state,after_state)
  values (actor,'create_market',p_code,btrim(p_reason),null,to_jsonb(after_row));
exception when unique_violation then
  raise exception 'market_exists' using errcode = '23505';
end;
$$;

create or replace function public.admin_update_market(
  p_code text,
  p_digital_sell_enabled boolean,
  p_physical_sell_enabled boolean,
  p_tax_status text,
  p_shipping_status text,
  p_compliance_status text,
  p_pricing_status text,
  p_payment_status text,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid; before_row public.markets%rowtype; after_row public.markets%rowtype; route_ready boolean := false;
begin
  actor := public.require_admin_settings_step_up();
  if p_reason is null or char_length(btrim(p_reason)) not between 15 and 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_code !~ '^[A-Z]{2}$' or p_tax_status not in ('pending','approved','rejected','legacy')
     or p_shipping_status not in ('pending','approved','rejected','legacy')
     or p_compliance_status not in ('pending','approved','rejected','legacy')
     or p_pricing_status not in ('pending','approved','rejected','legacy')
     or p_payment_status not in ('pending','approved','rejected','legacy') then
    raise exception 'market_invalid' using errcode = '22023';
  end if;
  select * into before_row from public.markets where code = p_code for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;

  if coalesce(p_digital_sell_enabled,false)
     and (p_tax_status not in ('approved','legacy') or p_compliance_status not in ('approved','legacy')
       or p_pricing_status not in ('approved','legacy') or p_payment_status not in ('approved','legacy')) then
    raise exception 'digital_readiness_incomplete' using errcode = '23514';
  end if;

  if coalesce(p_physical_sell_enabled,false) then
    if p_tax_status not in ('approved','legacy') or p_shipping_status not in ('approved','legacy')
       or p_compliance_status not in ('approved','legacy') or p_pricing_status not in ('approved','legacy')
       or p_payment_status not in ('approved','legacy') then
      raise exception 'physical_readiness_incomplete' using errcode = '23514';
    end if;
    select exists (
      select 1
      from public.supplier_shipping_services s
      join public.supplier_connections c on c.id = s.supplier_connection_id and c.enabled
      join public.product_supplier_mappings m on m.supplier_connection_id = s.supplier_connection_id
        and m.enabled and p_code = any(m.destination_countries)
      where s.enabled and s.terms_confirmed and p_code = any(s.destination_countries)
    ) into route_ready;
    if not route_ready then raise exception 'physical_route_missing' using errcode = '23514'; end if;
  end if;

  update public.markets
     set digital_sell_enabled = coalesce(p_digital_sell_enabled,false),
         physical_sell_enabled = coalesce(p_physical_sell_enabled,false),
         sell_enabled = coalesce(p_digital_sell_enabled,false) or coalesce(p_physical_sell_enabled,false),
         ship_enabled = coalesce(p_physical_sell_enabled,false),
         tax_status = p_tax_status, shipping_status = p_shipping_status,
         compliance_status = p_compliance_status, pricing_status = p_pricing_status,
         payment_status = p_payment_status, updated_at = now(), updated_by = actor
   where code = p_code
   returning * into after_row;
  insert into public.store_settings_audit(actor_id,action,resource_id,reason,before_state,after_state)
  values (actor,'update_market',p_code,btrim(p_reason),to_jsonb(before_row),to_jsonb(after_row));
end;
$$;

create or replace function public.admin_delete_market(p_code text, p_confirm text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare actor uuid; before_row public.markets%rowtype;
begin
  actor := public.require_admin_settings_step_up();
  if p_confirm <> 'SUPPRIMER' or p_reason is null or char_length(btrim(p_reason)) not between 15 and 500 then
    raise exception 'delete_confirmation_required' using errcode = '22023';
  end if;
  select * into before_row from public.markets where code = p_code for update;
  if not found then raise exception 'market_not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.orders o where o.shipping->>'country' = p_code or o.shipping->>'buyer_country' = p_code)
    or exists (select 1 from public.product_supplier_mappings m where p_code = any(m.destination_countries))
    or exists (select 1 from public.supplier_shipping_services s where p_code = any(s.destination_countries)) then
    raise exception 'market_in_use' using errcode = '23503';
  end if;
  delete from public.markets where code = p_code;
  insert into public.store_settings_audit(actor_id,action,resource_id,reason,before_state,after_state)
  values (actor,'delete_market',p_code,btrim(p_reason),to_jsonb(before_row),null);
end;
$$;

revoke all on function public.admin_save_store_settings(boolean,text,integer,integer,text) from public, anon, authenticated;
revoke all on function public.admin_create_market(text,text,text,text) from public, anon, authenticated;
revoke all on function public.admin_update_market(text,boolean,boolean,text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.admin_delete_market(text,text,text) from public, anon, authenticated;
grant execute on function public.admin_save_store_settings(boolean,text,integer,integer,text) to authenticated;
grant execute on function public.admin_create_market(text,text,text,text) to authenticated;
grant execute on function public.admin_update_market(text,boolean,boolean,text,text,text,text,text,text) to authenticated;
grant execute on function public.admin_delete_market(text,text,text) to authenticated;

commit;
