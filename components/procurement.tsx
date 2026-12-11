"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useErpStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { EmptyState, Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import type {
  ErpSummary,
  Order,
  OrderDetail,
  PoLine,
  Supplier,
} from "@/lib/erp";
import type { Branch, Row } from "@/lib/intel";

type DraftLine = { item_key: string; item_title: string; qty: string; unit_cost: string };

const EMPTY_SUPPLIER = {
  id: "",
  code: "",
  name: "",
  contact_name: "",
  email: "",
  phone: "",
  terms_days: "30",
  lead_time_days: "0",
};

function statusTone(status: string) {
  if (status === "received" || status === "matched") return "border-success/40 bg-success/10 text-success";
  if (status === "cancelled") return "border-border bg-muted/40 text-muted-foreground";
  if (status === "approved" || status === "partially_received") {
    return "border-info/40 bg-info/10 text-info";
  }
  return "border-warning/40 bg-warning/10 text-warning";
}

export default function ProcurementWorkspace() {
  const { status, error, busy, migrating, migrate } = useErpStatus();
  const ready = Boolean(status?.schema_ready);

  const suppliers = useIntel<{ rows: Supplier[]; total: number }>(ready ? "/api/erp/suppliers" : null);
  const orders = useIntel<{ rows: Order[]; total: number; value: number; qty: number }>(
    ready ? "/api/erp/orders" : null,
  );
  const branches = useIntel<Branch[]>(ready ? "/api/intel/branches" : null);
  const summary = useIntel<ErpSummary>(ready ? "/api/erp/summary" : null);

  const [supplierForm, setSupplierForm] = useState({ ...EMPTY_SUPPLIER });

  const [orderOpen, setOrderOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [branch, setBranch] = useState("");
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState<DraftLine[]>([
    { item_key: "", item_title: "", qty: "1", unit_cost: "" },
  ]);
  const [creating, setCreating] = useState(false);

  const [selected, setSelected] = useState<string | null>(null);
  const detail = useIntel<OrderDetail>(selected ? `/api/erp/orders/${selected}` : null);
  const [panel, setPanel] = useState<"receive" | "invoice" | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [receiveDate, setReceiveDate] = useState("");
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceTax, setInvoiceTax] = useState("0");
  const [invoiceQty, setInvoiceQty] = useState<Record<string, string>>({});
  const [invoiceCost, setInvoiceCost] = useState<Record<string, string>>({});
  const [matchResult, setMatchResult] = useState<OrderDetail["match"] | null>(null);

  const branchList = useMemo(
    () => (Array.isArray(branches.data) ? branches.data : []),
    [branches.data],
  );

  useEffect(() => {
    // Choose the first branch after the paint, not during the effect body.
    const timer = setTimeout(() => {
      const first = branchList[0]?.code;
      if (first) setBranch((current) => current || first);
    }, 0);
    return () => clearTimeout(timer);
  }, [branchList]);

  useEffect(() => {
    // Seed the receipt and invoice inputs from the loaded order after the paint.
    const timer = setTimeout(() => {
      if (!detail.data) return;
      const receive: Record<string, string> = {};
      const qty: Record<string, string> = {};
      const cost: Record<string, string> = {};
      for (const line of detail.data.lines) {
        const remaining = Math.max(0, Number(line.qty) - Number(line.received_qty));
        receive[line.id] = remaining ? String(remaining) : "";
        qty[line.id] = String(Number(line.received_qty) || remaining);
        cost[line.id] = String(line.unit_cost);
      }
      setReceiveQty(receive);
      setInvoiceQty(qty);
      setInvoiceCost(cost);
      setMatchResult(null);
      setPanel(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [detail.data]);

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setWorking(key);
    try {
      await action();
      toast.success(done);
      await Promise.all([orders.reload(), summary.reload(), detail.reload(), suppliers.reload()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The change was not saved."));
    } finally {
      setWorking(null);
    }
  }

  function saveSupplier() {
    if (!supplierForm.name.trim()) {
      toast.error("A supplier needs a name.");
      return;
    }
    void run(
      "supplier",
      () =>
        erpSend("/api/erp/suppliers", {
          ...supplierForm,
          terms_days: Number(supplierForm.terms_days) || 0,
          lead_time_days: Number(supplierForm.lead_time_days) || 0,
        }),
      "Supplier saved.",
    ).then(() => setSupplierForm({ ...EMPTY_SUPPLIER }));
  }

  function createOrder() {
    const lines = draft
      .filter((line) => line.item_key.trim())
      .map((line) => ({
        item_key: line.item_key.trim(),
        item_title: line.item_title.trim(),
        qty: Number(line.qty),
        unit_cost: Number(line.unit_cost || 0),
      }));
    if (!supplierId) {
      toast.error("Choose a supplier.");
      return;
    }
    if (!branch) {
      toast.error("Choose a branch.");
      return;
    }
    if (lines.length === 0) {
      toast.error("Add at least one line with an item number.");
      return;
    }
    void (async () => {
      setCreating(true);
      try {
        const created = await erpSend<OrderDetail>("/api/erp/orders", {
          supplier_id: supplierId,
          branch_code: branch,
          expected_date: expected || undefined,
          notes: notes || undefined,
          lines,
        });
        toast.success(`${created.po_number} saved as a draft.`);
        setOrderOpen(false);
        setDraft([{ item_key: "", item_title: "", qty: "1", unit_cost: "" }]);
        setNotes("");
        setSelected(created.id);
        await Promise.all([orders.reload(), summary.reload()]);
      } catch (failure) {
        toast.error(errorMessage(failure, "The purchase order was not saved."));
      } finally {
        setCreating(false);
      }
    })();
  }

  function setStatus(value: string) {
    if (!detail.data) return;
    void run("status", () =>
      erpSend(`/api/erp/orders/${detail.data!.id}/status`, { status: value }),
      `Order ${value}.`);
  }

  function submitReceive() {
    if (!detail.data) return;
    const lines = detail.data.lines
      .map((line) => ({ line, qty: Number(receiveQty[line.id] || 0) }))
      .filter((entry) => entry.qty > 0)
      .map((entry) => ({ po_line_id: entry.line.id, qty_received: entry.qty }));
    if (lines.length === 0) {
      toast.error("Enter the quantity that arrived.");
      return;
    }
    void run(
      "receive",
      () =>
        erpSend(`/api/erp/orders/${detail.data!.id}/grn`, {
          received_date: receiveDate || undefined,
          lines,
        }),
      "Goods receipt saved.",
    ).then(() => setPanel(null));
  }

  function submitInvoice() {
    if (!detail.data) return;
    if (!invoiceNumber.trim()) {
      toast.error("Enter the supplier invoice number.");
      return;
    }
    const lines = detail.data.lines
      .map((line) => ({
        item_key: line.item_key,
        qty: Number(invoiceQty[line.id] || 0),
        unit_cost: Number(invoiceCost[line.id] || 0),
      }))
      .filter((line) => line.qty > 0);
    if (lines.length === 0) {
      toast.error("The invoice needs at least one line.");
      return;
    }
    void run(
      "invoice",
      () =>
        erpSend("/api/erp/invoices", {
          invoice_number: invoiceNumber.trim(),
          supplier_id: detail.data!.supplier_id,
          po_id: detail.data!.id,
          branch_code: detail.data!.branch_code,
          invoice_date: invoiceDate || undefined,
          tax: Number(invoiceTax) || 0,
          lines,
        }),
      "Supplier invoice saved.",
    ).then(() => {
      setPanel(null);
      setInvoiceNumber("");
    });
  }

  async function runMatch() {
    if (!detail.data) return;
    setWorking("match");
    try {
      const result = await erpSend<{ rows: OrderDetail["match"] }>(
        `/api/erp/orders/${detail.data.id}/match`,
        {},
      );
      setMatchResult(result.rows);
      toast.success("Three-way match finished.");
      await Promise.all([detail.reload(), summary.reload()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The match did not run."));
    } finally {
      setWorking(null);
    }
  }

  const order = detail.data;
  const match = matchResult ?? order?.match ?? [];
  const supplierRows = suppliers.data?.rows ?? [];
  const canReceive = order && ["approved", "partially_received"].includes(order.status);
  const canInvoice = order && ["approved", "partially_received", "received"].includes(order.status);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Procurement"
        description="Raise a purchase order, receive the goods, record the supplier invoice and match the three documents. Every row is stored in Supabase; this screen never writes to iTrade."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void orders.reload();
                void suppliers.reload();
                void summary.reload();
              }}
              disabled={orders.busy}
            >
              {orders.busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
            <Button size="sm" onClick={() => setOrderOpen((value) => !value)} disabled={!ready}>
              <Plus />
              New purchase order
            </Button>
          </>
        }
      >
        <ErpGate
          status={status}
          error={error}
          busy={busy}
          onMigrate={migrate}
          migrating={migrating}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Open orders"
              value={formatNumber(summary.data?.open_orders ?? 0)}
              note={formatCurrency(summary.data?.open_order_value ?? 0)}
            />
            <StatCard
              label="Open invoices"
              value={formatNumber(summary.data?.open_invoices ?? 0)}
              note={formatCurrency(summary.data?.payable ?? 0)}
            />
            <StatCard
              label="Suppliers"
              value={formatNumber(suppliers.data?.total ?? 0)}
              note={`${supplierRows.filter((row) => row.active).length} active`}
            />
            <StatCard
              label="Paid to suppliers"
              value={formatCurrency(summary.data?.paid ?? 0)}
              note="From saved payments"
            />
          </div>

          <Tabs defaultValue="orders">
            <TabsList>
              <TabsTrigger value="orders">Purchase orders</TabsTrigger>
              <TabsTrigger value="suppliers">Suppliers</TabsTrigger>
            </TabsList>

            <TabsContent value="orders" className="space-y-4 pt-3">
              {orderOpen ? (
                <div className="space-y-3 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Supplier">
                      <select
                        aria-label="Supplier"
                        value={supplierId}
                        onChange={(event) => setSupplierId(event.target.value)}
                        className="h-8 min-w-44 rounded-md border border-input bg-transparent px-2 text-xs"
                      >
                        <option value="">Choose a supplier</option>
                        {supplierRows.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name} ({row.code})
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Branch">
                      <select
                        aria-label="Branch"
                        value={branch}
                        onChange={(event) => setBranch(event.target.value)}
                        className="h-8 min-w-36 rounded-md border border-input bg-transparent px-2 text-xs"
                      >
                        <option value="">Choose a branch</option>
                        {branchList.map((row) => (
                          <option key={row.code} value={row.code}>
                            {row.code}
                            {row.name ? ` · ${row.name}` : ""}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Expected date">
                      <Input
                        type="date"
                        value={expected}
                        onChange={(event) => setExpected(event.target.value)}
                        className="h-8 w-40 text-xs"
                      />
                    </Field>
                    <Field label="Note" className="min-w-56 flex-1">
                      <Input
                        value={notes}
                        onChange={(event) => setNotes(event.target.value)}
                        placeholder="Optional note for this order"
                        className="h-8 text-xs"
                      />
                    </Field>
                  </div>

                  <div className="space-y-2">
                    {draft.map((line, index) => (
                      <div key={index} className="flex flex-wrap items-end gap-2">
                        <Field label="Item number" className="min-w-36 flex-1">
                          <Input
                            value={line.item_key}
                            onChange={(event) =>
                              setDraft((rows) =>
                                rows.map((row, at) =>
                                  at === index ? { ...row, item_key: event.target.value } : row,
                                ),
                              )
                            }
                            className="h-8 text-xs"
                          />
                        </Field>
                        <Field label="Title" className="min-w-44 flex-1">
                          <Input
                            value={line.item_title}
                            onChange={(event) =>
                              setDraft((rows) =>
                                rows.map((row, at) =>
                                  at === index ? { ...row, item_title: event.target.value } : row,
                                ),
                              )
                            }
                            className="h-8 text-xs"
                          />
                        </Field>
                        <Field label="Quantity">
                          <Input
                            value={line.qty}
                            inputMode="decimal"
                            onChange={(event) =>
                              setDraft((rows) =>
                                rows.map((row, at) =>
                                  at === index ? { ...row, qty: event.target.value } : row,
                                ),
                              )
                            }
                            className="h-8 w-24 text-xs"
                          />
                        </Field>
                        <Field label="Unit cost">
                          <Input
                            value={line.unit_cost}
                            inputMode="decimal"
                            onChange={(event) =>
                              setDraft((rows) =>
                                rows.map((row, at) =>
                                  at === index ? { ...row, unit_cost: event.target.value } : row,
                                ),
                              )
                            }
                            className="h-8 w-28 text-xs"
                          />
                        </Field>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remove line"
                          onClick={() => setDraft((rows) => rows.filter((_, at) => at !== index))}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setDraft((rows) => [
                          ...rows,
                          { item_key: "", item_title: "", qty: "1", unit_cost: "" },
                        ])
                      }
                    >
                      <Plus />
                      Add line
                    </Button>
                    <Button size="sm" onClick={createOrder} disabled={creating}>
                      {creating ? <Loader2 className="animate-spin" /> : <FilePlus2 />}
                      Save draft order
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setOrderOpen(false)}>
                      Close
                    </Button>
                  </div>
                  {supplierRows.length === 0 ? (
                    <Notice tone="warning">
                      No supplier is saved yet. Add one on the Suppliers tab first.
                    </Notice>
                  ) : null}
                </div>
              ) : null}

              <DataTable
                rows={(orders.data?.rows ?? []) as unknown as Row[]}
                empty="No purchase order yet. Create one, or add a supplier first."
                columns={[
                  {
                    key: "po_number",
                    label: "Order",
                    render: (row) => (
                      <button
                        type="button"
                        className="font-medium hover:underline"
                        onClick={() => setSelected(String((row as unknown as Order).id))}
                      >
                        {String(row.po_number ?? "")}
                      </button>
                    ),
                  },
                  { key: "supplier_name", label: "Supplier" },
                  { key: "branch_code", label: "Branch" },
                  {
                    key: "status",
                    label: "Status",
                    render: (row) => (
                      <Badge variant="outline" className={statusTone(String(row.status ?? ""))}>
                        {String(row.status ?? "").replaceAll("_", " ")}
                      </Badge>
                    ),
                  },
                  { key: "expected_date", label: "Expected" },
                  { key: "line_count", label: "Lines", numeric: true },
                  {
                    key: "total_qty",
                    label: "Units",
                    numeric: true,
                    render: (row) => formatNumber(row.total_qty, 2),
                  },
                  {
                    key: "total_value",
                    label: "Value",
                    numeric: true,
                    render: (row) => formatCurrency(row.total_value),
                  },
                ]}
              />

              {order ? (
                <SectionCard
                  title={`${order.po_number} · ${order.supplier_name ?? ""}`}
                  description={`${order.branch_code} · ${order.status.replaceAll("_", " ")} · ${formatCurrency(order.total_value)}`}
                  actions={
                    <div className="flex flex-wrap gap-2">
                      {order.status === "draft" ? (
                        <Button size="sm" variant="outline" disabled={working !== null}
                          onClick={() => setStatus("submitted")}>
                          <Truck />
                          Submit
                        </Button>
                      ) : null}
                      {order.status === "submitted" ? (
                        <Button size="sm" disabled={working !== null} onClick={() => setStatus("approved")}>
                          <CheckCircle2 />
                          Approve
                        </Button>
                      ) : null}
                      {canReceive ? (
                        <Button size="sm" variant="outline" onClick={() => setPanel("receive")}>
                          <PackageCheck />
                          Receive goods
                        </Button>
                      ) : null}
                      {canInvoice ? (
                        <Button size="sm" variant="outline" onClick={() => setPanel("invoice")}>
                          <FilePlus2 />
                          Supplier invoice
                        </Button>
                      ) : null}
                      {canInvoice ? (
                        <Button size="sm" variant="outline" onClick={() => void runMatch()}
                          disabled={working !== null}>
                          {working === "match" ? <Loader2 className="animate-spin" /> : <ClipboardCheck />}
                          Run match
                        </Button>
                      ) : null}
                      {order.status !== "cancelled" && order.status !== "received" ? (
                        <Button size="sm" variant="ghost" disabled={working !== null}
                          onClick={() => setStatus("cancelled")}>
                          <XCircle />
                          Cancel
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
                        Close
                      </Button>
                    </div>
                  }
                >
                  <DataTable
                    rows={order.lines as unknown as Row[]}
                    empty="This order has no lines."
                    columns={[
                      { key: "item_key", label: "Item" },
                      { key: "item_title", label: "Title" },
                      { key: "qty", label: "Ordered", numeric: true, render: (row) => formatNumber(row.qty, 2) },
                      {
                        key: "received_qty",
                        label: "Received",
                        numeric: true,
                        render: (row) => formatNumber(row.received_qty, 2),
                      },
                      { key: "unit_cost", label: "Unit cost", numeric: true, render: (row) => formatCurrency(row.unit_cost) },
                      { key: "line_total", label: "Line total", numeric: true, render: (row) => formatCurrency(row.line_total) },
                    ]}
                  />

                  {panel === "receive" ? (
                    <div className="space-y-3 rounded-lg border border-border p-3">
                      <p className="text-xs font-medium">Goods receipt for {order.po_number}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Field label="Received date">
                          <Input type="date" value={receiveDate}
                            onChange={(event) => setReceiveDate(event.target.value)}
                            className="h-8 w-40 text-xs" />
                        </Field>
                      </div>
                      <div className="space-y-2">
                        {order.lines.map((line: PoLine) => (
                          <div key={line.id} className="flex items-center gap-3">
                            <span className="min-w-0 flex-1 truncate text-xs">
                              {line.item_key} · {line.item_title ?? ""}
                            </span>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              open {formatNumber(Number(line.qty) - Number(line.received_qty), 2)}
                            </span>
                            <Input
                              aria-label={`Receive quantity for ${line.item_key}`}
                              value={receiveQty[line.id] ?? ""}
                              inputMode="decimal"
                              onChange={(event) =>
                                setReceiveQty((rows) => ({ ...rows, [line.id]: event.target.value }))
                              }
                              className="h-8 w-24 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={submitReceive} disabled={working !== null}>
                          {working === "receive" ? <Loader2 className="animate-spin" /> : <PackageCheck />}
                          Save goods receipt
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setPanel(null)}>
                          Close
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {panel === "invoice" ? (
                    <div className="space-y-3 rounded-lg border border-border p-3">
                      <p className="text-xs font-medium">Supplier invoice for {order.po_number}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Field label="Invoice number">
                          <Input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)}
                            className="h-8 w-44 text-xs" />
                        </Field>
                        <Field label="Invoice date">
                          <Input type="date" value={invoiceDate}
                            onChange={(event) => setInvoiceDate(event.target.value)}
                            className="h-8 w-40 text-xs" />
                        </Field>
                        <Field label="Tax amount">
                          <Input value={invoiceTax} inputMode="decimal"
                            onChange={(event) => setInvoiceTax(event.target.value)}
                            className="h-8 w-28 text-xs" />
                        </Field>
                      </div>
                      <div className="space-y-2">
                        {order.lines.map((line: PoLine) => (
                          <div key={line.id} className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-xs">
                              {line.item_key} · {line.item_title ?? ""}
                            </span>
                            <Input
                              aria-label={`Invoice quantity for ${line.item_key}`}
                              value={invoiceQty[line.id] ?? ""}
                              inputMode="decimal"
                              onChange={(event) =>
                                setInvoiceQty((rows) => ({ ...rows, [line.id]: event.target.value }))
                              }
                              className="h-8 w-20 text-xs"
                            />
                            <Input
                              aria-label={`Invoice unit cost for ${line.item_key}`}
                              value={invoiceCost[line.id] ?? ""}
                              inputMode="decimal"
                              onChange={(event) =>
                                setInvoiceCost((rows) => ({ ...rows, [line.id]: event.target.value }))
                              }
                              className="h-8 w-24 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={submitInvoice} disabled={working !== null}>
                          {working === "invoice" ? <Loader2 className="animate-spin" /> : <FilePlus2 />}
                          Save invoice
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setPanel(null)}>
                          Close
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {order.grns.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Goods receipts</p>
                      <DataTable
                        rows={order.grns as unknown as Row[]}
                        empty="No receipt."
                        columns={[
                          { key: "grn_number", label: "GRN" },
                          { key: "received_date", label: "Received" },
                          { key: "status", label: "Status" },
                          { key: "created_at", label: "Saved", className: "whitespace-nowrap" },
                        ]}
                      />
                    </div>
                  ) : null}

                  {order.invoices.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Supplier invoices</p>
                      <DataTable
                        rows={order.invoices as unknown as Row[]}
                        empty="No invoice."
                        columns={[
                          { key: "invoice_number", label: "Invoice" },
                          { key: "invoice_date", label: "Date" },
                          { key: "subtotal", label: "Net", numeric: true, render: (row) => formatCurrency(row.subtotal) },
                          { key: "tax", label: "Tax", numeric: true, render: (row) => formatCurrency(row.tax) },
                          { key: "total", label: "Total", numeric: true, render: (row) => formatCurrency(row.total) },
                          { key: "status", label: "Status" },
                        ]}
                      />
                    </div>
                  ) : null}

                  {match.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Three-way match (order, receipt, invoice)
                      </p>
                      <DataTable
                        rows={match as unknown as Row[]}
                        empty="Run the match to compare the three documents."
                        columns={[
                          { key: "item_key", label: "Item" },
                          {
                            key: "status",
                            label: "Result",
                            render: (row) => (
                              <Badge variant="outline" className={statusTone(String(row.status ?? ""))}>
                                {String(row.status ?? "")}
                              </Badge>
                            ),
                          },
                          {
                            key: "ordered_qty",
                            label: "Ordered",
                            numeric: true,
                            render: (row) => formatNumber(row.ordered_qty, 2),
                          },
                          {
                            key: "received_qty",
                            label: "Received",
                            numeric: true,
                            render: (row) => formatNumber(row.received_qty, 2),
                          },
                          {
                            key: "invoiced_qty",
                            label: "Invoiced",
                            numeric: true,
                            render: (row) => formatNumber(row.invoiced_qty, 2),
                          },
                          {
                            key: "po_cost",
                            label: "Order cost",
                            numeric: true,
                            render: (row) => formatCurrency(row.po_cost),
                          },
                          {
                            key: "invoice_cost",
                            label: "Invoice cost",
                            numeric: true,
                            render: (row) => formatCurrency(row.invoice_cost),
                          },
                          {
                            key: "amount",
                            label: "Value gap",
                            numeric: true,
                            render: (row) => formatCurrency(row.amount),
                          },
                          { key: "detail", label: "Detail", className: "max-w-[320px] whitespace-normal" },
                        ]}
                      />
                    </div>
                  ) : null}
                </SectionCard>
              ) : null}
            </TabsContent>

            <TabsContent value="suppliers" className="space-y-4 pt-3">
              <div className="space-y-3 rounded-lg border border-border p-3">
                <p className="text-xs font-medium">
                  {supplierForm.id ? `Edit ${supplierForm.name}` : "Add a supplier"}
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <Field label="Name">
                    <Input value={supplierForm.name}
                      onChange={(event) => setSupplierForm((row) => ({ ...row, name: event.target.value }))}
                      className="h-8 text-xs" />
                  </Field>
                  <Field label="Code">
                    <Input value={supplierForm.code}
                      onChange={(event) => setSupplierForm((row) => ({ ...row, code: event.target.value }))}
                      placeholder="Generated from the name if blank"
                      className="h-8 text-xs" />
                  </Field>
                  <Field label="Contact">
                    <Input value={supplierForm.contact_name}
                      onChange={(event) => setSupplierForm((row) => ({ ...row, contact_name: event.target.value }))}
                      className="h-8 text-xs" />
                  </Field>
                  <Field label="Email">
                    <Input value={supplierForm.email}
                      onChange={(event) => setSupplierForm((row) => ({ ...row, email: event.target.value }))}
                      className="h-8 text-xs" />
                  </Field>
                  <Field label="Phone">
                    <Input value={supplierForm.phone}
                      onChange={(event) => setSupplierForm((row) => ({ ...row, phone: event.target.value }))}
                      className="h-8 text-xs" />
                  </Field>
                  <div className="flex gap-3">
                    <Field label="Terms (days)" className="flex-1">
                      <Input value={supplierForm.terms_days} inputMode="numeric"
                        onChange={(event) => setSupplierForm((row) => ({ ...row, terms_days: event.target.value }))}
                        className="h-8 text-xs" />
                    </Field>
                    <Field label="Lead time (days)" className="flex-1">
                      <Input value={supplierForm.lead_time_days} inputMode="numeric"
                        onChange={(event) => setSupplierForm((row) => ({ ...row, lead_time_days: event.target.value }))}
                        className="h-8 text-xs" />
                    </Field>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={saveSupplier} disabled={working === "supplier"}>
                    {working === "supplier" ? <Loader2 className="animate-spin" /> : <Plus />}
                    {supplierForm.id ? "Save changes" : "Add supplier"}
                  </Button>
                  {supplierForm.id ? (
                    <Button variant="ghost" size="sm" onClick={() => setSupplierForm({ ...EMPTY_SUPPLIER })}>
                      Cancel edit
                    </Button>
                  ) : null}
                </div>
              </div>

              {supplierRows.length === 0 ? (
                <EmptyState>No supplier is saved.</EmptyState>
              ) : (
                <DataTable
                  rows={supplierRows as unknown as Row[]}
                  empty="No supplier is saved."
                  columns={[
                    {
                      key: "name",
                      label: "Supplier",
                      render: (row) => (
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => {
                            const supplier = row as unknown as Supplier;
                            setSupplierForm({
                              id: supplier.id,
                              code: supplier.code,
                              name: supplier.name,
                              contact_name: supplier.contact_name ?? "",
                              email: supplier.email ?? "",
                              phone: supplier.phone ?? "",
                              terms_days: String(supplier.terms_days),
                              lead_time_days: String(supplier.lead_time_days),
                            });
                          }}
                        >
                          {String(row.name ?? "")}
                        </button>
                      ),
                    },
                    { key: "code", label: "Code" },
                    { key: "contact_name", label: "Contact" },
                    { key: "email", label: "Email" },
                    { key: "phone", label: "Phone" },
                    { key: "terms_days", label: "Terms", numeric: true },
                    { key: "lead_time_days", label: "Lead time", numeric: true },
                    {
                      key: "active",
                      label: "Active",
                      render: (row) => (Number(row.active) ? "Yes" : "No"),
                    },
                  ]}
                />
              )}
            </TabsContent>
          </Tabs>

        </ErpGate>
      </SectionCard>
    </div>
  );
}
