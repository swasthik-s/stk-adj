-- 000_base.sql — base tables every STOX database needs.
--
-- These tables hold the item master source data (products, outlets, barcodes)
-- and the app item list (items). 001_inventory_intelligence.sql adds indexes
-- on products and product_identifiers, so these tables must exist first.
-- Every statement is `create table if not exists`: a table that already
-- exists in Supabase is not changed.

create table if not exists outlets (
  outlet_code text primary key,
  outlet_name text,
  created_at timestamptz not null default now()
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  item_no text,
  title text,
  barcode text,
  cf numeric(18,6),
  unit text,
  category text,
  status text,
  scale_plu text,
  master_source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists product_identifiers (
  id bigserial primary key,
  product_id uuid not null references products (id) on delete cascade,
  identifier_type text,
  identifier_value text not null,
  source_system text,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists product_identifiers_product_idx
  on product_identifiers (product_id);

create table if not exists items (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists items_updated_at on items (updated_at desc);
