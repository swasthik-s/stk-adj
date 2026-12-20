"use client";

/** ERP calls. Reads are open on this PC. A write carries the session token. */

import { apiJson } from "@/lib/api";

const TOKEN_KEY = "stox.erp.token";

export type ErpStatus = {
  ok: boolean;
  schema_ready: boolean;
  tables: Record<string, boolean>;
  counts: Record<string, number>;
  detail?: string;
};

export type Role = "admin" | "manager" | "cashier" | "viewer";

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  manager: "Manager",
  cashier: "Cashier",
  viewer: "Viewer",
};

export type SessionUser = {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  /** Modules this user may open. Missing on an old session: treat as all. */
  modules?: string[];
  /** True when an admin set a custom module list for this user. */
  custom_modules?: boolean;
  /** What this user may change: admin, manage, write. */
  actions?: string[];
};

export type Supplier = {
  id: string;
  code: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  terms_days: number;
  lead_time_days: number;
  active: number;
};

export type PoLine = {
  id: string;
  po_id: string;
  item_key: string;
  item_title: string | null;
  barcode: string | null;
  qty: number;
  unit_cost: number;
  line_total: number;
  received_qty: number;
};

export type Grn = {
  id: string;
  grn_number: string;
  received_date: string | null;
  status: string;
  created_at: string;
};

export type Invoice = {
  id: string;
  invoice_number: string;
  supplier_name?: string;
  po_id: string | null;
  po_number?: string | null;
  branch_code: string;
  invoice_date: string | null;
  due_date: string | null;
  subtotal: number;
  tax: number;
  total: number;
  paid?: number;
  balance?: number;
  status: string;
};

export type Order = {
  id: string;
  po_number: string;
  branch_code: string;
  supplier_id: string;
  supplier_name?: string | null;
  status: string;
  order_date: string | null;
  expected_date: string | null;
  total_qty: number;
  total_value: number;
  line_count?: number;
  created_at: string;
};

export type OrderDetail = Order & {
  lines: PoLine[];
  grns: Grn[];
  invoices: Invoice[];
  match: MatchRow[];
};

export type MatchRow = {
  id: string;
  item_key: string | null;
  status: "matched" | "variance" | "incomplete";
  ordered_qty: number | null;
  received_qty: number | null;
  invoiced_qty: number | null;
  po_cost: number | null;
  invoice_cost: number | null;
  amount: number | null;
  detail: string;
};

export type Payment = {
  id: string;
  payment_number: string;
  supplier_name?: string | null;
  invoice_number?: string | null;
  paid_at: string | null;
  amount: number;
  method: string;
  reference: string | null;
};

export type LedgerRow = {
  id: string;
  entry_date: string;
  branch_code: string;
  account: string;
  debit: number;
  credit: number;
  document_type: string;
  document_id: string;
  memo: string | null;
};

export type ErpSummary = {
  open_orders: number;
  open_order_value: number;
  open_invoices: number;
  payable: number;
  paid: number;
  debit: number;
  credit: number;
};

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // A locked-down browser can refuse storage. The session then lasts one page.
  }
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { "x-stox-token": token } : {};
}

export function erpGet<T>(url: string): Promise<T> {
  return apiJson<T>(url, { cache: "no-store", headers: authHeaders() });
}

export function erpSend<T>(
  url: string,
  body: unknown,
  method: "POST" | "PATCH" | "PUT" | "DELETE" = "POST",
): Promise<T> {
  return apiJson<T>(url, {
    method,
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: method === "DELETE" ? undefined : JSON.stringify(body ?? {}),
  });
}

export const ERP_TABLES = [
  "stox_suppliers",
  "stox_purchase_orders",
  "stox_po_lines",
  "stox_grns",
  "stox_grn_lines",
  "stox_supplier_invoices",
  "stox_invoice_lines",
  "stox_match_results",
  "stox_payments",
  "stox_ledger",
  "stox_users",
  "stox_sessions",
  "stox_audit",
];

export const ORDER_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "partially_received",
  "received",
  "cancelled",
];
