-- 004_erp_ops.sql — warehouse, chart of accounts, periods, HR, production,
-- assets and CRM.
--
-- Every statement is additive: `create table if not exists` only. Existing
-- tables and rows are never changed. Timestamps are text. The SQL runs on
-- PostgreSQL (Supabase) and on SQLite (acceptance tests).

-- ---------- warehouse ----------

create table if not exists stox_bins (
  id text primary key,
  branch_code text not null,
  code text not null,
  name text,
  kind text not null default 'shelf',
  active integer not null default 1,
  created_at text not null,
  updated_at text not null,
  unique (branch_code, code)
);

create table if not exists stox_putaway (
  id text primary key,
  grn_id text not null,
  grn_line_id text not null,
  branch_code text not null,
  bin_id text not null,
  item_key text not null,
  qty numeric(14,4) not null,
  created_by text,
  created_at text not null
);

create index if not exists stox_putaway_bin on stox_putaway (bin_id, item_key);
create index if not exists stox_putaway_line on stox_putaway (grn_line_id);

create table if not exists stox_stock_counts (
  id text primary key,
  count_number text not null unique,
  branch_code text not null,
  bin_id text not null,
  status text not null default 'posted',
  note text,
  created_by text,
  created_at text not null
);

create table if not exists stox_count_lines (
  id text primary key,
  count_id text not null references stox_stock_counts (id) on delete cascade,
  item_key text not null,
  expected_qty numeric(14,4) not null default 0,
  counted_qty numeric(14,4) not null default 0,
  variance numeric(14,4) not null default 0,
  note text
);

create index if not exists stox_count_lines_count on stox_count_lines (count_id);

create table if not exists stox_supplier_returns (
  id text primary key,
  return_number text not null unique,
  supplier_id text not null,
  grn_id text not null,
  branch_code text not null,
  returned_at text not null,
  status text not null default 'posted',
  notes text,
  created_by text,
  created_at text not null
);

create table if not exists stox_return_lines (
  id text primary key,
  return_id text not null references stox_supplier_returns (id) on delete cascade,
  item_key text not null,
  qty numeric(14,4) not null,
  unit_cost numeric(14,4) not null default 0,
  reason text
);

create index if not exists stox_return_lines_return on stox_return_lines (return_id);

-- ---------- chart of accounts and periods ----------

create table if not exists stox_accounts (
  id text primary key,
  code text not null unique,
  name text not null unique,
  kind text not null,
  active integer not null default 1,
  created_at text not null
);

create table if not exists stox_periods (
  id text primary key,
  period text not null unique,
  status text not null default 'open',
  locked_at text,
  locked_by text
);

-- ---------- people ----------

create table if not exists stox_employees (
  id text primary key,
  employee_number text not null unique,
  full_name text not null,
  branch_code text not null,
  job_title text,
  department text,
  hire_date text,
  end_date text,
  salary numeric(14,4) not null default 0,
  currency text not null default 'AED',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_leave (
  id text primary key,
  employee_id text not null,
  kind text not null default 'annual',
  start_date text not null,
  end_date text not null,
  days integer not null default 0,
  status text not null default 'pending',
  note text,
  created_at text not null
);

create index if not exists stox_leave_employee on stox_leave (employee_id);

-- ---------- production ----------

create table if not exists stox_boms (
  id text primary key,
  name text not null,
  output_key text not null,
  output_qty numeric(14,4) not null default 1,
  active integer not null default 1,
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_bom_lines (
  id text primary key,
  bom_id text not null references stox_boms (id) on delete cascade,
  component_key text not null,
  qty numeric(14,4) not null
);

create index if not exists stox_bom_lines_bom on stox_bom_lines (bom_id);

create table if not exists stox_production_orders (
  id text primary key,
  order_number text not null unique,
  bom_id text not null,
  output_key text not null,
  branch_code text not null,
  qty_planned numeric(14,4) not null default 0,
  qty_produced numeric(14,4) not null default 0,
  status text not null default 'planned',
  started_at text,
  finished_at text,
  created_by text,
  created_at text not null
);

-- ---------- assets ----------

create table if not exists stox_assets (
  id text primary key,
  asset_code text not null unique,
  name text not null,
  branch_code text not null,
  category text,
  acquired_on text,
  cost numeric(14,4) not null default 0,
  salvage numeric(14,4) not null default 0,
  life_months integer not null default 60,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_depreciation (
  id text primary key,
  asset_id text not null,
  period text not null,
  amount numeric(14,4) not null default 0,
  posted_at text not null,
  unique (asset_id, period)
);

-- ---------- CRM ----------

create table if not exists stox_customers (
  id text primary key,
  code text not null unique,
  name text not null,
  phone text,
  email text,
  branch_code text not null,
  terms_days integer not null default 0,
  active integer not null default 1,
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_crm_activities (
  id text primary key,
  customer_id text not null,
  kind text not null default 'note',
  at text not null,
  subject text,
  body text,
  actor text,
  created_at text not null
);

create index if not exists stox_crm_activities_customer on stox_crm_activities (customer_id);
