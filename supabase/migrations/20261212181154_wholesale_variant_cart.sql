-- Wholesale quantity tiers, aggregated across all variants of a product.
begin;
alter table public.products
  add column if not exists wholesale_tiers jsonb not null default '[]'::jsonb
  check (jsonb_typeof(wholesale_tiers) = 'array');

create or replace function public.create_cart_order(
  p_lines jsonb,
  p_email text,
  p_visitor text,
  p_terms text,
  p_waiver boolean,
  p_ip_hash text,
  p_hold_minutes integer default 35,
  p_shipping jsonb default null,
  p_shipping_cents integer default null,
  p_shipping_method_code text default null,
  p_shipping_method_label text default null,
  p_shipping_quote jsonb default null
)
returns table(order_id uuid, amount_cents integer, subtotal_cents integer, shipping_cents integer, has_physical boolean, items jsonb, error text)
language plpgsql
set search_path to 'public'
as $function$
#variable_conflict use_column
declare
  msg text; l record; p public.products%rowtype; v public.product_variants%rowtype; c public.categories%rowtype;
  oid uuid := gen_random_uuid(); price int; avail int; sub int := 0; ship int := 0; phys boolean := false; has_paid_digital boolean := false;
  out_items jsonb := '[]'::jsonb; seen_phys uuid[] := '{}'; nlines int;
  supplier_enabled boolean; supplier_interval int; supplier_synced_at timestamptz; supplier_mode text; dynamic_shipping_applied boolean := false;
  product_qty int := 0; discount_percent int := 0; applied_tier_qty int := 0; tier_row jsonb;
begin
  perform public.expire_stale_orders();
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
    return query select null::uuid, 0, 0, 0, false, '[]'::jsonb, 'Panier vide ou invalide.'; return;
  end if;

  if p_shipping_cents is not null and p_shipping_cents < 0 then
    return query select null::uuid, 0, 0, 0, false, '[]'::jsonb, 'Montant de livraison invalide.'; return;
  end if;

  if p_shipping_method_code is not null and char_length(btrim(p_shipping_method_code)) > 120 then
    return query select null::uuid, 0, 0, 0, false, '[]'::jsonb, 'Méthode de livraison invalide.'; return;
  end if;

  insert into public.orders (
    id, product_id, customer_email, amount_cents, status, visitor_id, consent_terms_version, consent_at,
    consent_digital_waiver, consent_ip_hash, stock_reserved, reserved_until, shipping,
    shipping_method_code, shipping_method_label, shipping_quote
  )
  values (
    oid, null, p_email, 0, 'pending', p_visitor, p_terms, now(), coalesce(p_waiver, false), p_ip_hash,
    true, now() + make_interval(mins => greatest(p_hold_minutes, 5)), p_shipping,
    nullif(btrim(p_shipping_method_code), ''), nullif(btrim(p_shipping_method_label), ''), p_shipping_quote
  );

  for l in
    select (x->>'p')::uuid as pid, nullif(x->>'v', '')::uuid as vid, sum(least(greatest((x->>'q')::int, 1), 100)) as qty
    from jsonb_array_elements(p_lines) x group by 1, 2 order by 1, 2
  loop
    select * into p from public.products where id = l.pid and status = 'published' for update;
    if not found then
      raise exception 'indisponible' using errcode = 'P0001', detail = 'Un produit de votre panier n''est plus disponible.';
    end if;

    if p.category_id is not null then
      select * into c from public.categories where id = p.category_id;
      if found and not c.sellable then
        raise exception 'indisponible' using errcode = 'P0001', detail = format('« %s » n''est pas disponible à la vente.', p.title);
      end if;
    end if;

    v := null;
    price := p.price_cents;
    if l.vid is not null then
      select * into v from public.product_variants where id = l.vid and product_id = p.id and active for update;
      if not found then raise exception 'indisponible' using errcode = 'P0001', detail = format('La déclinaison choisie pour « %s » n''est plus disponible.', p.title); end if;
      price := coalesce(v.price_cents, p.price_cents);
    elsif p.kind = 'physical' and exists (select 1 from public.product_variants x where x.product_id = p.id and x.active) then
      raise exception 'indisponible' using errcode = 'P0001', detail = format('Choisissez une déclinaison pour « %s ».', p.title);
    end if;

    -- A wholesale threshold counts all selected variants of this product together.
    select coalesce(sum(least(greatest((x->>'q')::int, 1), 100)), 0)::int
      into product_qty
      from jsonb_array_elements(p_lines) x
     where (x->>'p')::uuid = p.id;
    if product_qty > 100 then
      raise exception 'quantity_limit' using errcode = 'P0001', detail = format('Maximum 100 unités par produit (« %s »).', p.title);
    end if;
    discount_percent := 0;
    applied_tier_qty := 0;
    if p.kind = 'physical' and jsonb_typeof(p.wholesale_tiers) = 'array' then
      for tier_row in select value from jsonb_array_elements(p.wholesale_tiers) loop
        if coalesce(tier_row->>'min_qty', '') ~ '^[0-9]{1,3}$'
          and coalesce(tier_row->>'discount_percent', '') ~ '^[0-9]{1,2}$' then
          if (tier_row->>'min_qty')::int between 2 and 100
            and (tier_row->>'discount_percent')::int between 1 and 80
            and (tier_row->>'min_qty')::int <= product_qty
            and (tier_row->>'min_qty')::int > applied_tier_qty then
            discount_percent := (tier_row->>'discount_percent')::int;
            applied_tier_qty := (tier_row->>'min_qty')::int;
          end if;
        end if;
      end loop;
    end if;
    if discount_percent > 0 then
      price := round(price * (100 - discount_percent) / 100.0)::int;
    end if;

    if l.qty > 1 and p.kind <> 'physical' then
      raise exception 'indisponible' using errcode = 'P0001', detail = format('« %s » ne se commande qu''en un exemplaire.', p.title);
    end if;

    if p.kind = 'physical' then
      phys := true;

      if p.seller_type = 'supplier' then
        supplier_enabled := null;
        supplier_mode := null;
        supplier_interval := null;
        supplier_synced_at := null;

        select sc.enabled, sc.fulfillment_mode, sc.sync_interval_seconds, m.last_synced_at
          into supplier_enabled, supplier_mode, supplier_interval, supplier_synced_at
          from public.product_supplier_mappings m
          join public.supplier_connections sc on sc.id = m.supplier_connection_id
         where m.product_id = p.id
           and m.enabled
           and ((m.variant_id is null and v.id is null) or m.variant_id = v.id)
         order by m.available desc, m.last_synced_at desc nulls last
         limit 1;

        if supplier_enabled is null or not supplier_enabled then
          raise exception 'supplier_unavailable' using errcode = 'P0001', detail = format('« %s » est temporairement indisponible : le fournisseur n''est pas correctement connecté.', p.title);
        end if;

        if supplier_synced_at is null or now() - supplier_synced_at > make_interval(secs => greatest(coalesce(supplier_interval, 900), 60) * 3) then
          raise exception 'supplier_stale' using errcode = 'P0001', detail = format('« %s » est temporairement indisponible : la disponibilité fournisseur n''est pas assez récente.', p.title);
        end if;
      end if;

      if p.track_stock then
        avail := case when v.id is not null then v.stock_qty else p.stock_qty end;
        if avail < l.qty then
          raise exception 'stock' using errcode = 'P0001',
            detail = case when avail <= 0 then format('« %s » est épuisé.', p.title)
                          else format('Il ne reste que %s exemplaire(s) de « %s ».', avail, p.title) end;
        end if;
        if v.id is not null then update public.product_variants set stock_qty = stock_qty - l.qty where id = v.id;
        else update public.products set stock_qty = stock_qty - l.qty where id = p.id; end if;
        insert into public.stock_movements (product_id, variant_id, delta, reason, reference)
          values (p.id, v.id, -l.qty, 'vente', oid::text);
      end if;

      if not (p.id = any (seen_phys)) then
        seen_phys := seen_phys || p.id;
        if p.seller_type = 'supplier' and p_shipping_cents is not null then
          if not dynamic_shipping_applied then
            ship := ship + p_shipping_cents;
            dynamic_shipping_applied := true;
          end if;
        else
          ship := ship + coalesce(p.shipping_cents, 0);
        end if;
      end if;
    elsif p.kind = 'digital' and price > 0 then
      has_paid_digital := true;
    end if;

    insert into public.order_items (order_id, product_id, variant_id, title, variant_label, sku, kind, unit_price_cents, qty)
    values (oid, p.id, v.id, p.title, v.label, coalesce(v.sku, p.sku), p.kind, price, l.qty::int);

    sub := sub + price * l.qty::int;
    out_items := out_items || jsonb_build_object(
      'product_id', p.id, 'title', p.title, 'variant_label', v.label, 'unit_price_cents', price,
      'qty', l.qty::int, 'kind', p.kind, 'image', p.images->0->>'url'
    );
  end loop;

  if has_paid_digital and not coalesce(p_waiver, false) then
    raise exception 'waiver' using errcode = 'P0001', detail = 'Pour un contenu numérique payant, vous devez accepter la renonciation au droit de rétractation.';
  end if;

  if sub + ship > 0 and sub + ship < 50 then
    raise exception 'minimum' using errcode = 'P0001', detail = 'Le montant minimum de paiement est de 0,50 €.';
  end if;

  update public.orders set amount_cents = sub + ship, subtotal_cents = sub, shipping_cents = ship where id = oid;
  return query select oid, sub + ship, sub, ship, phys, out_items, null::text;
exception when sqlstate 'P0001' then
  get stacked diagnostics msg = pg_exception_detail;
  return query select null::uuid, 0, 0, 0, false, '[]'::jsonb, msg;
end $function$;

revoke all on function public.create_cart_order(jsonb, text, text, text, boolean, text, integer, jsonb, integer, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_cart_order(jsonb, text, text, text, boolean, text, integer, jsonb, integer, text, text, jsonb) to service_role;
commit;
