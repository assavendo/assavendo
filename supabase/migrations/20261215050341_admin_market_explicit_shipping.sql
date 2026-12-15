-- Explicit per-market shipping switch and strict reviewed states for checkout channels.
begin;

create or replace function public.admin_update_market(
  p_code text,
  p_digital_sell_enabled boolean,
  p_physical_sell_enabled boolean,
  p_ship_enabled boolean,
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
     and (p_tax_status <> 'approved' or p_compliance_status <> 'approved'
       or p_pricing_status <> 'approved' or p_payment_status <> 'approved') then
    raise exception 'digital_readiness_incomplete' using errcode = '23514';
  end if;

  if coalesce(p_physical_sell_enabled,false) then
    if not coalesce(p_ship_enabled,false) then
      raise exception 'physical_shipping_disabled' using errcode = '23514';
    end if;
    if p_tax_status <> 'approved' or p_shipping_status <> 'approved'
       or p_compliance_status <> 'approved' or p_pricing_status <> 'approved'
       or p_payment_status <> 'approved' then
      raise exception 'physical_readiness_incomplete' using errcode = '23514';
    end if;
    select exists (
      select 1
      from public.supplier_shipping_services s
      join public.supplier_connections c on c.id = s.supplier_connection_id and c.enabled
      join public.product_supplier_mappings m on m.supplier_connection_id = s.supplier_connection_id
        and m.enabled and p_code = any(m.destination_countries)
        and m.available and m.supplier_qty > 0 and m.supplier_cost_cents > 0
        and m.last_synced_at >= now() - interval '24 hours'
      join public.products product on product.id = m.product_id
        and product.kind = 'physical' and product.status = 'published'
        and (not product.track_stock or product.stock_qty > 0)
      where s.enabled and s.terms_confirmed and p_code = any(s.destination_countries)
    ) into route_ready;
    if not route_ready then raise exception 'physical_route_missing' using errcode = '23514'; end if;
  end if;

  update public.markets
     set digital_sell_enabled = coalesce(p_digital_sell_enabled,false),
         physical_sell_enabled = coalesce(p_physical_sell_enabled,false),
         sell_enabled = coalesce(p_digital_sell_enabled,false) or coalesce(p_physical_sell_enabled,false),
         ship_enabled = coalesce(p_ship_enabled,false),
         tax_status = p_tax_status, shipping_status = p_shipping_status,
         compliance_status = p_compliance_status, pricing_status = p_pricing_status,
         payment_status = p_payment_status, updated_at = now(), updated_by = actor
   where code = p_code
   returning * into after_row;
  insert into public.store_settings_audit(actor_id,action,resource_id,reason,before_state,after_state)
  values (actor,'update_market',p_code,btrim(p_reason),to_jsonb(before_row),to_jsonb(after_row));
end;
$$;

-- Preserve the old RPC while routing it through the same strict validation.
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
declare existing_ship_enabled boolean;
begin
  select ship_enabled into existing_ship_enabled from public.markets where code = p_code;
  perform public.admin_update_market(
    p_code,p_digital_sell_enabled,p_physical_sell_enabled,coalesce(existing_ship_enabled,false),
    p_tax_status,p_shipping_status,p_compliance_status,p_pricing_status,p_payment_status,p_reason
  );
end;
$$;

revoke all on function public.admin_update_market(text,boolean,boolean,boolean,text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.admin_update_market(text,boolean,boolean,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.admin_update_market(text,boolean,boolean,boolean,text,text,text,text,text,text) to authenticated;
grant execute on function public.admin_update_market(text,boolean,boolean,text,text,text,text,text,text) to authenticated;

commit;
