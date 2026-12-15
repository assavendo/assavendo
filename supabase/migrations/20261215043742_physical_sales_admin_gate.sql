-- One audited admin switch controls physical product visibility and sales.
begin;

alter table public.store_settings
  add column if not exists physical_sales_enabled boolean not null default false;

drop function if exists public.admin_save_store_settings(boolean,text,integer,integer,text);

-- Replace the previous RPC signature so all global settings continue to be written atomically.
create or replace function public.admin_save_store_settings(
  p_checkout_enabled boolean,
  p_physical_sales_enabled boolean,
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

  if coalesce(p_physical_sales_enabled, false) then
    if not coalesce(p_checkout_enabled, false) then
      raise exception 'physical_checkout_disabled' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from public.markets m
      join public.supplier_connections c on c.enabled
      join public.product_supplier_mappings p on p.supplier_connection_id = c.id
        and p.enabled and m.code = any(p.destination_countries)
        and p.available and p.supplier_qty > 0
        and p.supplier_cost_cents > 0 and p.last_synced_at >= now() - interval '24 hours'
      join public.products product on product.id = p.product_id
        and product.kind = 'physical' and product.status = 'published'
        and (not product.track_stock or product.stock_qty > 0)
      join public.supplier_shipping_services s on s.supplier_connection_id = c.id
        and s.enabled and s.terms_confirmed and m.code = any(s.destination_countries)
      where m.physical_sell_enabled and m.ship_enabled
        and m.tax_status = 'approved'
        and m.shipping_status = 'approved'
        and m.compliance_status = 'approved'
        and m.pricing_status = 'approved'
        and m.payment_status = 'approved'
    ) then
      raise exception 'physical_route_missing' using errcode = '23514';
    end if;
  end if;

  select * into before_row from public.store_settings where id = 1 for update;
  update public.store_settings
     set checkout_enabled = coalesce(p_checkout_enabled,false),
         physical_sales_enabled = coalesce(p_physical_sales_enabled,false),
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

revoke all on function public.admin_save_store_settings(boolean,boolean,text,integer,integer,text) from public, anon, authenticated;
grant execute on function public.admin_save_store_settings(boolean,boolean,text,integer,integer,text) to authenticated;

commit;
