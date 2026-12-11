-- 001_inventory_intelligence.sql
-- Additive only. Nothing here drops, renames or rewrites an existing table.
-- The ingestion agent writes the stox_source_* tables. STOX writes the
-- stox_reconciliation_* and stox_issue_* tables. The two never mix.
--
-- Run with:  python -m backend.core.migrate   (or the Database page button)

create table if not exists stox_ingest_runs (
  id bigserial primary key,
  source_system text not null default 'itrade',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  rows_read bigint not null default 0,
  rows_written bigint not null default 0,
  tables text[] not null default '{}',
  message text
);
create index if not exists stox_ingest_runs_started_idx on stox_ingest_runs (started_at desc);

-- One row per source transaction line, already converted to base units.
-- This is the only table the reconciliation reads for stock in and stock out.
create table if not exists stox_movements (
  id bigserial primary key,
  source_system text not null default 'itrade',
  source_table text not null,
  source_doc_no text,
  source_line_no integer,
  txn_type text not null,
  txn_date date not null,
  branch_code text not null,
  item_key text not null,
  item_no text,
  barcode text,
  qty numeric(18,4) not null default 0,
  unit text,
  conversion numeric(18,6),
  base_qty numeric(18,4) not null default 0,
  unit_cost numeric(18,4),
  unit_price numeric(18,4),
  reference text,
  ingested_at timestamptz not null default now()
);
create index if not exists stox_movements_date_idx on stox_movements (txn_date);
create index if not exists stox_movements_branch_date_idx on stox_movements (branch_code, txn_date);
create index if not exists stox_movements_item_idx on stox_movements (item_key, txn_date);
create index if not exists stox_movements_barcode_idx on stox_movements (barcode);
create index if not exists stox_movements_type_idx on stox_movements (txn_type);
create unique index if not exists stox_movements_source_key
  on stox_movements (source_system, source_table, source_doc_no, source_line_no)
  where source_doc_no is not null and source_line_no is not null;

-- Closing stock as counted or reported at the end of a day.
create table if not exists stox_stock_snapshots (
  id bigserial primary key,
  snapshot_date date not null,
  branch_code text not null,
  item_key text not null,
  item_no text,
  barcode text,
  qty numeric(18,4),
  value numeric(18,4),
  source_system text not null default 'itrade',
  ingested_at timestamptz not null default now()
);
create unique index if not exists stox_stock_snapshots_day_key
  on stox_stock_snapshots (snapshot_date, branch_code, item_key);
create index if not exists stox_stock_snapshots_item_idx on stox_stock_snapshots (item_key, snapshot_date);

create table if not exists stox_branch_prices (
  id bigserial primary key,
  branch_code text not null,
  item_key text not null,
  item_no text,
  barcode text,
  selling_price numeric(18,4),
  cost_price numeric(18,4),
  effective_from date not null default current_date,
  source_system text not null default 'itrade',
  ingested_at timestamptz not null default now()
);
create unique index if not exists stox_branch_prices_key
  on stox_branch_prices (branch_code, item_key, effective_from);

-- STOX output: one run per report date and branch.
create table if not exists stox_reconciliation_runs (
  id uuid primary key default gen_random_uuid(),
  report_date date not null,
  branch_code text not null,
  status text not null default 'running',
  opening_from date,
  line_count integer not null default 0,
  matched_count integer not null default 0,
  variance_count integer not null default 0,
  incomplete_count integer not null default 0,
  variance_value numeric(18,4) not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists stox_reconciliation_runs_date_idx on stox_reconciliation_runs (report_date desc, branch_code);

create table if not exists stox_reconciliation_lines (
  id bigserial primary key,
  run_id uuid not null references stox_reconciliation_runs (id) on delete cascade,
  branch_code text not null,
  item_key text not null,
  item_title text,
  barcode text,
  opening_qty numeric(18,4),
  grn_qty numeric(18,4) not null default 0,
  sales_return_qty numeric(18,4) not null default 0,
  transfer_in_qty numeric(18,4) not null default 0,
  adjustment_pos_qty numeric(18,4) not null default 0,
  sales_qty numeric(18,4) not null default 0,
  purchase_return_qty numeric(18,4) not null default 0,
  transfer_out_qty numeric(18,4) not null default 0,
  damage_qty numeric(18,4) not null default 0,
  adjustment_neg_qty numeric(18,4) not null default 0,
  expected_qty numeric(18,4),
  actual_qty numeric(18,4),
  variance_qty numeric(18,4),
  unit_cost numeric(18,4),
  variance_value numeric(18,4),
  status text not null default 'incomplete',
  note text
);
create index if not exists stox_reconciliation_lines_run_idx on stox_reconciliation_lines (run_id);
create index if not exists stox_reconciliation_lines_status_idx on stox_reconciliation_lines (run_id, status);

-- STOX output: one table for exceptions and data-quality findings.
create table if not exists stox_issues (
  id bigserial primary key,
  detected_at timestamptz not null default now(),
  kind text not null,
  code text not null,
  severity text not null default 'Medium',
  branch_code text,
  item_key text,
  item_title text,
  barcode text,
  detail text,
  amount numeric(18,4),
  source_ref text,
  status text not null default 'open',
  run_id uuid references stox_reconciliation_runs (id) on delete set null
);
create index if not exists stox_issues_kind_idx on stox_issues (kind, detected_at desc);
create index if not exists stox_issues_code_idx on stox_issues (code);
create index if not exists stox_issues_item_idx on stox_issues (item_key);

-- Indexes on the existing master tables, so the joins above stay fast at
-- 300,000+ items. Additive only; the columns and rows do not change.
create index if not exists products_item_no_idx on products (item_no);
create index if not exists products_barcode_idx on products (barcode);
create index if not exists product_identifiers_value_idx on product_identifiers (identifier_value);
