-- Keep the prior settings RPC callable while preview deployments roll forward.
-- It preserves the new physical-sales switch and delegates MFA/auditing to the new RPC.
begin;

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
declare keep_physical_sales boolean;
begin
  select physical_sales_enabled into keep_physical_sales
  from public.store_settings where id = 1;
  perform public.admin_save_store_settings(
    p_checkout_enabled,
    coalesce(keep_physical_sales, false),
    p_default_currency,
    p_default_supplier_margin_bps,
    p_default_supplier_markup_cents,
    p_reason
  );
end;
$$;

revoke all on function public.admin_save_store_settings(boolean,text,integer,integer,text) from public, anon, authenticated;
grant execute on function public.admin_save_store_settings(boolean,text,integer,integer,text) to authenticated;

commit;
