begin;

create table if not exists public.supplier_shipping_services (
  id uuid primary key default gen_random_uuid(),
  supplier_connection_id uuid not null references public.supplier_connections(id) on delete cascade,
  code text not null check (code ~ '^[a-z0-9][a-z0-9_-]{1,79}$'),
  name text not null check (char_length(name) between 2 and 120),
  mode text not null check (mode in ('air','sea','road','rail','other')),
  origin_country text not null check (origin_country ~ '^[A-Z]{2}$'),
  destination_countries text[] not null check (cardinality(destination_countries) > 0),
  calculation_basis text not null check (calculation_basis in ('kg','cbm')),
  unit_rate numeric(14,4) not null check (unit_rate > 0),
  currency text not null check (currency in ('USD','EUR','GBP')),
  billing_increment numeric(12,6) not null check (billing_increment > 0),
  minimum_charge numeric(12,2) not null check (minimum_charge >= 0),
  max_billable_quantity numeric(12,6) check (max_billable_quantity is null or max_billable_quantity > 0),
  min_days integer not null check (min_days between 0 and 365),
  max_days integer not null check (max_days between min_days and 365),
  terms_confirmed boolean not null default false,
  enabled boolean not null default false,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint supplier_shipping_services_enabled_terms_check check (not enabled or terms_confirmed),
  constraint supplier_shipping_services_connection_code_uidx unique (supplier_connection_id, code)
);

create index if not exists supplier_shipping_services_route_idx
  on public.supplier_shipping_services(supplier_connection_id, enabled, origin_country);

alter table public.supplier_shipping_services enable row level security;

commit;
