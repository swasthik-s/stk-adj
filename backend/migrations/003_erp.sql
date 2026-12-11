-- 003_erp.sql — procurement, three-way match, finance and users.
--
-- Every statement is additive. Existing tables and rows are never changed.
-- The SQL runs on PostgreSQL (Supabase) and on SQLite (the acceptance tests).
-- Timestamps are text so both databases store the same value.

create table if not exists stox_suppliers (
  id text primary key,
  code text not null unique,
  name text not null,
  contact_name text,
  email text,
  phone text,
  terms_days integer not null default 30,
  lead_time_days integer not null default 0,
  active integer not null default 1,
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_purchase_orders (
  id text primary key,
  po_number text not null unique,
  branch_code text not null,
  supplier_id text not null,
  status text not null default 'draft',
  order_date text,
  expected_date text,
  currency text not null default 'AED',
  notes text,
  created_by text,
  approved_by text,
  approved_at text,
  total_qty numeric(14,4) not null default 0,
  total_value numeric(14,4) not null default 0,
  created_at text not null,
  updated_at text not null
);

create table if not exists stox_po_lines (
  id text primary key,
  po_id text not null references stox_purchase_orders (id) on delete cascade,
  item_key text not null,
  item_title text,
  barcode text,
  qty numeric(14,4) not null,
  unit_cost numeric(14,4) not null default 0,
  line_total numeric(14,4) not null default 0,
  received_qty numeric(14,4) not null default 0
);

create index if not exists stox_po_lines_po on stox_po_lines (po_id);

create table if not exists stox_grns (
  id text primary key,
  grn_number text not null unique,
  po_id text not null,
  branch_code text not null,
  supplier_id text not null,
  received_date text,
  status text not null default 'received',
  notes text,
  created_by text,
  created_at text not null
);

create index if not exists stox_grns_po on stox_grns (po_id);

create table if not exists stox_grn_lines (
  id text primary key,
  grn_id text not null references stox_grns (id) on delete cascade,
  po_line_id text,
  item_key text not null,
  qty_received numeric(14,4) not null,
  unit_cost numeric(14,4) not null default 0,
  batch text,
  expiry text
);

create index if not exists stox_grn_lines_grn on stox_grn_lines (grn_id);

create table if not exists stox_supplier_invoices (
  id text primary key,
  invoice_number text not null unique,
  supplier_id text not null,
  po_id text,
  branch_code text not null,
  invoice_date text,
  due_date text,
  subtotal numeric(14,4) not null default 0,
  tax numeric(14,4) not null default 0,
  total numeric(14,4) not null default 0,
  status text not null default 'open',
  created_by text,
  created_at text not null
);

create index if not exists stox_supplier_invoices_po on stox_supplier_invoices (po_id);

create table if not exists stox_invoice_lines (
  id text primary key,
  invoice_id text not null references stox_supplier_invoices (id) on delete cascade,
  item_key text not null,
  qty numeric(14,4) not null,
  unit_cost numeric(14,4) not null default 0,
  line_total numeric(14,4) not null default 0
);

create index if not exists stox_invoice_lines_invoice on stox_invoice_lines (invoice_id);

create table if not exists stox_match_results (
  id text primary key,
  po_id text not null,
  invoice_id text,
  grn_id text,
  item_key text,
  check_type text not null,
  status text not null,
  ordered_qty numeric(14,4),
  received_qty numeric(14,4),
  invoiced_qty numeric(14,4),
  po_cost numeric(14,4),
  invoice_cost numeric(14,4),
  amount numeric(14,4),
  detail text,
  created_at text not null
);

create index if not exists stox_match_results_po on stox_match_results (po_id);

create table if not exists stox_payments (
  id text primary key,
  payment_number text not null unique,
  supplier_id text not null,
  invoice_id text,
  branch_code text not null,
  paid_at text,
  amount numeric(14,4) not null,
  method text not null default 'bank',
  reference text,
  created_by text,
  created_at text not null
);

create table if not exists stox_ledger (
  id text primary key,
  entry_date text not null,
  branch_code text not null,
  account text not null,
  debit numeric(14,4) not null default 0,
  credit numeric(14,4) not null default 0,
  document_type text not null,
  document_id text not null,
  memo text,
  created_at text not null
);

create index if not exists stox_ledger_document on stox_ledger (document_type, document_id);

create table if not exists stox_users (
  id text primary key,
  username text not null unique,
  display_name text not null,
  role text not null default 'viewer',
  password_hash text not null,
  password_salt text not null,
  active integer not null default 1,
  created_at text not null,
  last_login text
);

create table if not exists stox_sessions (
  token text primary key,
  user_id text not null,
  created_at text not null,
  expires_at text not null
);

create table if not exists stox_audit (
  id text primary key,
  at text not null,
  actor text,
  action text not null,
  entity text not null,
  entity_id text,
  detail text
);

create index if not exists stox_audit_entity on stox_audit (entity, entity_id);
