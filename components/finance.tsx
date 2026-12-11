"use client";

import { useEffect, useMemo, useState } from "react";
import { Banknote, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useErpStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import type { ErpSummary, Invoice, LedgerRow, Payment } from "@/lib/erp";
import type { Row } from "@/lib/intel";

const METHODS = ["bank", "cash", "card", "cheque"];

export default function FinanceWorkspace() {
  const { status, error, busy, migrating, migrate } = useErpStatus();
  const ready = Boolean(status?.schema_ready);

  const invoices = useIntel<{ rows: Invoice[]; total: number }>(
    ready ? "/api/erp/invoices" : null,
  );
  const payments = useIntel<{ rows: Payment[]; total: number }>(
    ready ? "/api/erp/payments" : null,
  );
  const ledger = useIntel<{
    rows: LedgerRow[];
    accounts: { account: string; debit: number; credit: number; balance: number }[];
  }>(ready ? "/api/erp/ledger" : null);
  const summary = useIntel<ErpSummary>(ready ? "/api/erp/summary" : null);

  const open = useMemo(
    () => (invoices.data?.rows ?? []).filter((row) => Number(row.balance ?? 0) > 0.009),
    [invoices.data],
  );
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("bank");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Fill the amount after the paint, so the effect does not set state while it runs.
    const timer = setTimeout(() => {
      if (!invoiceId) return;
      const invoice = open.find((row) => row.id === invoiceId);
      if (invoice) setAmount(String(Number(invoice.balance ?? invoice.total ?? 0).toFixed(2)));
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId]);

  async function pay() {
    if (!invoiceId) {
      toast.error("Choose an open invoice.");
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter the amount paid.");
      return;
    }
    setSaving(true);
    try {
      await erpSend("/api/erp/payments", {
        invoice_id: invoiceId,
        amount: value,
        method,
        reference: reference || undefined,
        paid_at: paidAt || undefined,
      });
      toast.success("Payment saved and posted to the ledger.");
      setInvoiceId("");
      setAmount("");
      setReference("");
      await Promise.all([invoices.reload(), payments.reload(), ledger.reload(), summary.reload()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The payment was not saved."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Finance"
        description="Supplier invoices, payments and double-entry ledger lines. Every invoice and payment is written once and never edited; a correction is a new document."
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              void invoices.reload();
              void payments.reload();
              void ledger.reload();
              void summary.reload();
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Refresh
          </Button>
        }
      >
        <ErpGate status={status} error={error} busy={busy} onMigrate={migrate} migrating={migrating}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Open payable"
              value={formatCurrency(summary.data?.payable ?? 0)}
              note={`${formatNumber(summary.data?.open_invoices ?? 0)} open invoice(s)`}
            />
            <StatCard label="Paid" value={formatCurrency(summary.data?.paid ?? 0)} />
            <StatCard label="Ledger debit" value={formatCurrency(summary.data?.debit ?? 0)} />
            <StatCard
              label="Debit − credit"
              value={formatCurrency((summary.data?.debit ?? 0) - (summary.data?.credit ?? 0))}
              note="Must be zero for a balanced ledger"
            />
          </div>

          <Tabs defaultValue="invoices">
            <TabsList>
              <TabsTrigger value="invoices">Supplier invoices</TabsTrigger>
              <TabsTrigger value="payments">Payments</TabsTrigger>
              <TabsTrigger value="ledger">Ledger</TabsTrigger>
            </TabsList>

            <TabsContent value="invoices" className="space-y-4 pt-3">
              <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
                <Field label="Open invoice" className="min-w-64 flex-1">
                  <select
                    aria-label="Open invoice"
                    value={invoiceId}
                    onChange={(event) => setInvoiceId(event.target.value)}
                    className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                  >
                    <option value="">Choose an invoice</option>
                    {open.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.invoice_number} · {row.supplier_name ?? ""} ·{" "}
                        {formatCurrency(row.balance ?? row.total)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Amount">
                  <Input
                    value={amount}
                    inputMode="decimal"
                    onChange={(event) => setAmount(event.target.value)}
                    className="h-8 w-32 text-xs"
                  />
                </Field>
                <Field label="Method">
                  <select
                    aria-label="Payment method"
                    value={method}
                    onChange={(event) => setMethod(event.target.value)}
                    className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                  >
                    {METHODS.map((entry) => (
                      <option key={entry} value={entry}>
                        {entry}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Paid on">
                  <Input
                    type="date"
                    value={paidAt}
                    onChange={(event) => setPaidAt(event.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </Field>
                <Field label="Reference">
                  <Input
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    className="h-8 w-36 text-xs"
                  />
                </Field>
                <Button size="sm" onClick={pay} disabled={saving || open.length === 0}>
                  {saving ? <Loader2 className="animate-spin" /> : <Banknote />}
                  Save payment
                </Button>
              </div>

              {open.length === 0 && (invoices.data?.rows.length ?? 0) > 0 ? (
                <Notice tone="success" title="Every invoice is paid">
                  No open balance remains.
                </Notice>
              ) : null}

              <DataTable
                rows={(invoices.data?.rows ?? []) as unknown as Row[]}
                empty="No supplier invoice yet. Create one from a purchase order on the Procurement screen."
                columns={[
                  { key: "invoice_number", label: "Invoice" },
                  { key: "supplier_name", label: "Supplier" },
                  { key: "po_number", label: "Order" },
                  { key: "branch_code", label: "Branch" },
                  { key: "invoice_date", label: "Date" },
                  { key: "due_date", label: "Due" },
                  { key: "subtotal", label: "Net", numeric: true, render: (row) => formatCurrency(row.subtotal) },
                  { key: "tax", label: "Tax", numeric: true, render: (row) => formatCurrency(row.tax) },
                  { key: "total", label: "Total", numeric: true, render: (row) => formatCurrency(row.total) },
                  { key: "paid", label: "Paid", numeric: true, render: (row) => formatCurrency(row.paid) },
                  { key: "balance", label: "Balance", numeric: true, render: (row) => formatCurrency(row.balance) },
                  {
                    key: "status",
                    label: "Status",
                    render: (row) => (
                      <Badge
                        variant="outline"
                        className={
                          String(row.status) === "paid"
                            ? "border-success/40 bg-success/10 text-success"
                            : "border-warning/40 bg-warning/10 text-warning"
                        }
                      >
                        {String(row.status ?? "")}
                      </Badge>
                    ),
                  },
                ]}
              />
            </TabsContent>

            <TabsContent value="payments" className="space-y-3 pt-3">
              <DataTable
                rows={(payments.data?.rows ?? []) as unknown as Row[]}
                empty="No payment yet."
                columns={[
                  { key: "payment_number", label: "Payment" },
                  { key: "supplier_name", label: "Supplier" },
                  { key: "invoice_number", label: "Invoice" },
                  { key: "paid_at", label: "Paid on" },
                  { key: "method", label: "Method" },
                  { key: "reference", label: "Reference" },
                  { key: "amount", label: "Amount", numeric: true, render: (row) => formatCurrency(row.amount) },
                ]}
              />
            </TabsContent>

            <TabsContent value="ledger" className="space-y-4 pt-3">
              <DataTable
                rows={(ledger.data?.accounts ?? []) as unknown as Row[]}
                empty="No ledger line yet."
                columns={[
                  { key: "account", label: "Account" },
                  { key: "debit", label: "Debit", numeric: true, render: (row) => formatCurrency(row.debit) },
                  { key: "credit", label: "Credit", numeric: true, render: (row) => formatCurrency(row.credit) },
                  { key: "balance", label: "Balance", numeric: true, render: (row) => formatCurrency(row.balance) },
                ]}
              />
              <DataTable
                rows={(ledger.data?.rows ?? []) as unknown as Row[]}
                empty="No ledger line yet."
                columns={[
                  { key: "entry_date", label: "Date" },
                  { key: "branch_code", label: "Branch" },
                  { key: "account", label: "Account" },
                  { key: "debit", label: "Debit", numeric: true, render: (row) => formatCurrency(row.debit) },
                  { key: "credit", label: "Credit", numeric: true, render: (row) => formatCurrency(row.credit) },
                  { key: "document_type", label: "Source" },
                  { key: "memo", label: "Memo" },
                ]}
              />
              <Notice tone="info" title="How the ledger is built">
                A goods receipt debits Goods received and credits Stock in transit. A supplier invoice
                debits Purchases and Tax recoverable and credits Accounts payable. A payment debits
                Accounts payable and credits Bank. The screen never changes an entry: it writes a new
                document instead.
              </Notice>
            </TabsContent>
          </Tabs>
        </ErpGate>
      </SectionCard>
    </div>
  );
}
