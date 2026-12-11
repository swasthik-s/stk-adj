"use client";

/**
 * Shared types and loaders for the inventory intelligence screens.
 * Every screen shows only what the database returns.
 */

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

export type IntelTableCounts = Record<string, number>;

export type IntelStatus = {
  ok: boolean;
  schema_ready: boolean;
  tables: Record<string, boolean>;
  counts: IntelTableCounts;
  last_ingest: {
    status: string;
    started_at: string | null;
    finished_at: string | null;
    rows_read: number;
    rows_written: number;
    message: string | null;
  } | null;
  last_snapshot: { date: string | null; branches: number } | null;
  last_reconciliation: {
    id: string;
    report_date: string | null;
    branch_code: string;
    status: string;
    line_count: number;
    variance_count: number;
    incomplete_count: number;
    variance_value: number;
    created_at: string | null;
  } | null;
  movement_range?: { from: string | null; to: string | null };
  detail?: string;
};

export type Branch = { code: string; name: string | null };

export type ItemRow = {
  id: string;
  item_no: string | null;
  title: string | null;
  barcode: string | null;
  cf: string | number | null;
  unit: string | null;
  category: string | null;
  status: string | null;
  master_source: string | null;
  barcode_count: number;
  price: number | null;
  stock: number | null;
};

export type ItemsResponse = {
  total: number;
  page: number;
  size: number;
  items: ItemRow[];
};

export type BarcodeRow = {
  barcode: string;
  identifier_type: string | null;
  source_system: string | null;
  is_primary: boolean | null;
  item_no: string | null;
  title: string | null;
  cf: string | number | null;
  unit: string | null;
  units_on_item: number;
};

export type ItemProfile = {
  id: string;
  item_no: string | null;
  title: string | null;
  barcode: string | null;
  cf: string | number | null;
  unit: string | null;
  category: string | null;
  status: string | null;
  scale_plu: string | null;
  master_source: string | null;
  item_key: string;
  identifiers: {
    identifier_type: string | null;
    identifier_value: string;
    source_system: string | null;
    is_primary: boolean | null;
  }[];
  prices: { branch_code: string; selling_price: number | null; cost_price: number | null; effective_from: string | null }[];
  stock: { branch_code: string; snapshot_date: string | null; qty: number | null; value: number | null }[];
  movement_totals: {
    branch_code: string;
    txn_type: string;
    lines: number;
    qty: number | null;
    first_day: string | null;
    last_day: string | null;
  }[];
};

export type MovementsResponse = {
  total: number;
  page: number;
  size: number;
  rows: Row[];
  by_type: { txn_type: string; lines: number; qty: number | null; value: number | null }[];
  by_branch: { branch_code: string; lines: number; qty: number | null }[];
};

export type ReconSummary = {
  lines: number;
  matched: number;
  variance: number;
  incomplete: number;
  variance_value: number;
  variance_units: number;
};

export type ReconResponse = {
  summary: ReconSummary;
  total: number;
  page: number;
  size: number;
  rows: Row[];
  report_date: string;
  branch_code: string;
  opening_from?: string | null;
  detail?: string;
};

export type RunRow = {
  id: string;
  report_date: string | null;
  branch_code: string;
  status: string;
  line_count: number;
  matched_count: number;
  variance_count: number;
  incomplete_count: number;
  variance_value: number | null;
  created_at: string | null;
};

export type RunsResponse = { total: number; page: number; size: number; rows: RunRow[] };

export type IssueRow = {
  id: number;
  detected_at: string | null;
  kind: string;
  code: string;
  severity: string;
  branch_code: string | null;
  item_key: string | null;
  item_title: string | null;
  barcode: string | null;
  detail: string | null;
  amount: number | null;
  source_ref: string | null;
  status: string;
};

export type IssuesResponse = {
  total: number;
  page: number;
  size: number;
  rows: IssueRow[];
  by_code: { kind: string; code: string; n: number; amount: number | null }[];
};

export type ReportResponse = {
  kind: string;
  title: string;
  columns: string[];
  rows: Row[];
  detail: string;
};

export type DetectResponse = { ok: boolean; total: number; found: Record<string, number> };

export const EXCEPTION_LABELS: Record<string, string> = {
  negative_stock: "Negative stock",
  missing_transaction: "Missing transactions",
  duplicate_transaction: "Duplicate transactions",
  missing_item_mapping: "Missing item mapping",
  incorrect_unit_conversion: "Incorrect unit conversion",
  unexplained_variance: "Unexplained stock variance",
  selling_below_cost: "Selling below cost",
  branch_inconsistency: "Branch inconsistency",
};

export const QUALITY_LABELS: Record<string, string> = {
  missing_master_data: "Missing master data",
  invalid_barcode: "Invalid barcodes",
  missing_unit: "Missing units",
  invalid_price: "Invalid prices",
  missing_transaction_reference: "Missing transaction references",
  incomplete_snapshot: "Incomplete stock snapshots",
  unrecognized_transaction_type: "Unrecognized transaction types",
};

export const MOVEMENT_LABELS: Record<string, string> = {
  GRN: "GRN (stock in)",
  SALES: "Sales (stock out)",
  SALES_RETURN: "Sales returns",
  PURCHASE_RETURN: "Purchase returns",
  TRANSFER_IN: "Transfer receipts",
  TRANSFER_OUT: "Transfer issues",
  ADJUSTMENT_POS: "Positive adjustments",
  ADJUSTMENT_NEG: "Negative adjustments",
  DAMAGE: "Damages",
};

export function label(map: Record<string, string>, code: string | null | undefined, fallback = "—") {
  if (!code) return fallback;
  return map[code] ?? code.replaceAll("_", " ");
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
