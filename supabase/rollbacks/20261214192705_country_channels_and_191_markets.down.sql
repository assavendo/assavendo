-- Intentionally leave the additive market registry rows in place to avoid deleting
-- countries or operator edits made after the forward migration. Roll back only the new switches.
begin;
alter table public.markets drop column if exists digital_sell_enabled;
alter table public.markets drop column if exists physical_sell_enabled;
commit;
