-- Revenir d'abord à un déploiement ne dépendant pas de cancel_pending_order.
begin;
drop trigger if exists orders_check_pending_cart on public.orders;
drop function if exists public.check_pending_cart();
drop function if exists public.cancel_pending_order(uuid, text);
commit;
