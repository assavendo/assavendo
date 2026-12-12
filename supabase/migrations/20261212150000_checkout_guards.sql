-- Contrôles à la fin de create_cart_order, après insertion des lignes. Une erreur
-- P0001 annule aussi la réservation et est renvoyée au client par cette RPC.
begin;
set local lock_timeout = '3s';

create function public.check_pending_cart() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.amount_cents = 0 and exists (
    select 1 from public.order_items where order_id = new.id and kind = 'physical'
  ) then
    raise exception 'physical_free' using errcode = 'P0001',
      detail = 'Un produit physique gratuit doit avoir des frais de livraison avant de pouvoir être commandé.';
  end if;
  if exists (
    select 1 from public.order_items i
    where i.order_id = new.id and i.kind = 'digital' and not exists (
      select 1 from public.product_deliverables d
      join storage.objects f on f.bucket_id = 'deliverables' and f.name = d.storage_path
      where d.product_id = i.product_id
    )
  ) then
    raise exception 'missing_file' using errcode = 'P0001',
      detail = 'Un fichier numérique du panier est momentanément indisponible. Aucun paiement demandé.';
  end if;
  return new;
end $$;
revoke all on function public.check_pending_cart() from public, anon, authenticated;
grant execute on function public.check_pending_cart() to service_role;

create trigger orders_check_pending_cart before update of amount_cents on public.orders
for each row when (new.product_id is null and new.status = 'pending')
execute function public.check_pending_cart();

-- Un seul verrou et une seule transaction, y compris si Stripe rejoue un échec.
-- Avant la création de la session, seul l'identifiant de commande est connu.
create function public.cancel_pending_order(p_order_id uuid, p_session_id text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare oid uuid;
begin
  select id into oid from public.orders
  where (id = p_order_id or (p_order_id is null and stripe_session_id = p_session_id))
    and (stripe_session_id is null or stripe_session_id = p_session_id)
    and (status = 'pending' or (status = 'canceled' and stock_reserved))
  for update;
  if not found then return false; end if;
  perform public.release_order_stock(oid);
  update public.orders set status = 'canceled' where id = oid;
  return true;
end $$;
revoke all on function public.cancel_pending_order(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_pending_order(uuid, text) to service_role;
commit;
