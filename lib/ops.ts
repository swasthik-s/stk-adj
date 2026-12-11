"use client";

/** Types for the warehouse, accounting, people, production, asset and CRM modules. */

export const OPS_TABLES = [
  "stox_bins",
  "stox_putaway",
  "stox_stock_counts",
  "stox_count_lines",
  "stox_supplier_returns",
  "stox_return_lines",
  "stox_accounts",
  "stox_periods",
  "stox_employees",
  "stox_leave",
  "stox_boms",
  "stox_bom_lines",
  "stox_production_orders",
  "stox_assets",
  "stox_depreciation",
  "stox_customers",
  "stox_crm_activities",
];

export const BIN_KINDS = ["shelf", "floor", "chiller", "freezer", "quarantine", "returns"];
export const ACCOUNT_KINDS = ["asset", "liability", "equity", "income", "expense"];
export const LEAVE_KINDS = ["annual", "sick", "unpaid", "emergency", "other"];
export const LEAVE_STATUSES = ["pending", "approved", "refused"];
export const CRM_KINDS = ["note", "call", "visit", "email", "complaint", "meeting"];

export type Bin = {
  id: string;
  branch_code: string;
  code: string;
  name: string | null;
  kind: string;
  active: number;
  putaway_qty: number;
};

export type Receipt = {
  id: string;
  grn_number: string;
  branch_code: string;
  received_date: string | null;
  supplier_name: string | null;
  received_qty: number;
  placed_qty: number;
  items: { grn_line_id: string; item_key: string; qty_received: number; placed: number }[];
};

export type PutawayRow = {
  id: string;
  bin_code: string | null;
  grn_number: string | null;
  item_key: string;
  qty: number;
  created_at: string;
};

export type BinStock = {
  branch_code: string;
  bin_id: string;
  bin_code: string | null;
  item_key: string;
  qty: number;
};

export type CountRow = {
  id: string;
  count_number: string;
  branch_code: string;
  bin_code: string | null;
  status: string;
  line_count: number;
  variance_lines: number;
  variance_qty: number;
  created_at: string;
};

export type CountDetail = CountRow & {
  lines: {
    id: string;
    item_key: string;
    expected_qty: number;
    counted_qty: number;
    variance: number;
    note: string | null;
  }[];
};

export type SupplierReturn = {
  id: string;
  return_number: string;
  supplier_name: string | null;
  grn_number: string | null;
  returned_at: string;
  qty: number;
  value: number;
};

export type Account = {
  id: string;
  code: string;
  name: string;
  kind: string;
  active: number;
  debit: number;
  credit: number;
  balance: number;
};

export type Period = {
  id: string;
  period: string;
  status: string;
  locked_at: string | null;
  locked_by: string | null;
};

export type Employee = {
  id: string;
  employee_number: string;
  full_name: string;
  branch_code: string;
  job_title: string | null;
  department: string | null;
  hire_date: string | null;
  salary: number;
  currency: string;
  status: string;
};

export type LeaveRow = {
  id: string;
  employee_id: string;
  full_name: string | null;
  employee_number: string | null;
  kind: string;
  start_date: string;
  end_date: string;
  days: number;
  status: string;
  note: string | null;
};

export type Bom = {
  id: string;
  name: string;
  output_key: string;
  output_qty: number;
  active: number;
  line_count: number;
  components: { id: string; component_key: string; qty: number }[];
};

export type ProductionOrder = {
  id: string;
  order_number: string;
  bom_name: string | null;
  output_key: string;
  branch_code: string;
  qty_planned: number;
  qty_produced: number;
  status: string;
  created_at: string;
};

export type Asset = {
  id: string;
  asset_code: string;
  name: string;
  branch_code: string;
  category: string | null;
  acquired_on: string | null;
  cost: number;
  salvage: number;
  life_months: number;
  status: string;
  depreciated: number;
};

export type DepreciationRow = {
  id: string;
  asset_code: string | null;
  name: string | null;
  period: string;
  amount: number;
  posted_at: string;
};

export type Customer = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  branch_code: string;
  terms_days: number;
  active: number;
};

export type CrmActivity = {
  id: string;
  customer_id: string;
  customer_name: string | null;
  kind: string;
  at: string;
  subject: string | null;
  body: string | null;
  actor: string | null;
};

/** The month key used by a period lock and a depreciation run. */
export function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}
