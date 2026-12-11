"use client";

import { useState } from "react";
import { Factory, Loader2, PackagePlus, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { OPS_TABLES } from "@/lib/ops";
import type { Bom, ProductionOrder } from "@/lib/ops";
import type { Row } from "@/lib/intel";

type Component = { component_key: string; qty: string };

export default function ProductionWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const boms = useIntel<{ rows: Bom[]; total: number }>(ready ? "/api/ops/boms" : null);
  const orders = useIntel<{ rows: ProductionOrder[]; total: number }>(
    ready ? "/api/ops/production" : null,
  );

  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [outputKey, setOutputKey] = useState("");
  const [outputQty, setOutputQty] = useState("1");
  const [components, setComponents] = useState<Component[]>([{ component_key: "", qty: "" }]);

  const [bomId, setBomId] = useState("");
  const [branch, setBranch] = useState("OUT-001");
  const [qtyPlanned, setQtyPlanned] = useState("");
  const [produced, setProduced] = useState<Record<string, string>>({});

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([boms.reload(), orders.reload()]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function setComponent(index: number, patch: Partial<Component>) {
    setComponents((rows) =>
      rows.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    );
  }

  async function saveBom() {
    if (!name.trim() || !outputKey.trim()) {
      toast.error("Enter the name and the output item.");
      return;
    }
    const lines = components
      .filter((row) => row.component_key.trim())
      .map((row) => ({ component_key: row.component_key.trim(), qty: Number(row.qty) }));
    if (lines.length === 0) {
      toast.error("Add at least one component with a quantity.");
      return;
    }
    if (lines.some((line) => !Number.isFinite(line.qty) || line.qty <= 0)) {
      toast.error("Every component needs a quantity above zero.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/boms", {
          name: name.trim(),
          output_key: outputKey.trim(),
          output_qty: Number(outputQty) || 1,
          lines,
        }),
      "Bill of materials saved.",
    );
    if (ok) {
      setName("");
      setOutputKey("");
      setOutputQty("1");
      setComponents([{ component_key: "", qty: "" }]);
    }
  }

  async function createOrder() {
    if (!bomId) {
      toast.error("Choose a bill of materials.");
      return;
    }
    const quantity = Number(qtyPlanned);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error("Enter the planned quantity.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/production", {
          bom_id: bomId,
          branch_code: branch.trim().toUpperCase(),
          qty_planned: quantity,
        }),
      "Production order created.",
    );
    if (ok) setQtyPlanned("");
  }

  async function completeOrder(order: ProductionOrder) {
    const quantity = Number(produced[order.id] ?? 0);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error("Enter the quantity produced.");
      return;
    }
    const ok = await run(
      () => erpSend(`/api/ops/production/${order.id}/complete`, { qty_produced: quantity }),
      "Production recorded.",
    );
    if (ok) setProduced((rows) => ({ ...rows, [order.id]: "" }));
  }

  const open = (orders.data?.rows ?? []).filter((row) => row.status !== "done");

  return (
    <SectionCard
      title="Production"
      description="Bills of materials and production orders. A bill lists the components for one output batch; a production order records how much was planned and how much was made."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void boms.reload();
            void orders.reload();
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Refresh
        </Button>
      }
    >
      <ErpGate
        status={status}
        error={error}
        busy={busy}
        needs={OPS_TABLES}
        onMigrate={migrate}
        migrating={migrating}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Bills of materials" value={formatNumber(boms.data?.rows.length ?? 0)} />
          <StatCard label="Open orders" value={formatNumber(open.length)} />
          <StatCard
            label="Produced units"
            value={formatNumber(
              (orders.data?.rows ?? []).reduce((total, row) => total + Number(row.qty_produced ?? 0), 0),
            )}
          />
        </div>

        <Tabs defaultValue="orders">
          <TabsList>
            <TabsTrigger value="orders">Production orders</TabsTrigger>
            <TabsTrigger value="boms">Bills of materials</TabsTrigger>
          </TabsList>

          <TabsContent value="orders" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Bill of materials" className="min-w-52">
                <select
                  aria-label="Bill of materials"
                  value={bomId}
                  onChange={(event) => setBomId(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a bill</option>
                  {(boms.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name} → {row.output_key} × {formatNumber(row.output_qty)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Branch">
                <Input
                  value={branch}
                  onChange={(event) => setBranch(event.target.value.toUpperCase())}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Planned quantity">
                <Input
                  value={qtyPlanned}
                  inputMode="decimal"
                  onChange={(event) => setQtyPlanned(event.target.value)}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Button size="sm" onClick={createOrder} disabled={saving || (boms.data?.rows.length ?? 0) === 0}>
                {saving ? <Loader2 className="animate-spin" /> : <PackagePlus />}
                Create order
              </Button>
            </div>

            {(boms.data?.rows.length ?? 0) === 0 ? (
              <Notice tone="info" title="Save a bill of materials first">
                A production order needs a bill: the output item and its components.
              </Notice>
            ) : null}

            <DataTable
              rows={(orders.data?.rows ?? []) as unknown as Row[]}
              empty="No production order yet."
              columns={[
                { key: "order_number", label: "Order" },
                { key: "bom_name", label: "Bill" },
                { key: "output_key", label: "Output" },
                { key: "branch_code", label: "Branch" },
                { key: "qty_planned", label: "Planned", numeric: true, render: (row) => formatNumber(row.qty_planned) },
                { key: "qty_produced", label: "Produced", numeric: true, render: (row) => formatNumber(row.qty_produced) },
                {
                  key: "status",
                  label: "Status",
                  render: (row) => (
                    <Badge
                      variant="outline"
                      className={
                        String(row.status) === "done"
                          ? "border-success/40 bg-success/10 text-success"
                          : "border-warning/40 bg-warning/10 text-warning"
                      }
                    >
                      {String(row.status ?? "")}
                    </Badge>
                  ),
                },
                {
                  key: "id",
                  label: "Record output",
                  render: (row) => {
                    const order = row as unknown as ProductionOrder;
                    if (order.status === "done") return null;
                    return (
                      <span className="flex items-center gap-1">
                        <Input
                          value={produced[order.id] ?? ""}
                          inputMode="decimal"
                          onChange={(event) =>
                            setProduced((rows) => ({ ...rows, [order.id]: event.target.value }))
                          }
                          className="h-6 w-16 text-xs"
                        />
                        <Button size="sm" className="h-6 px-2" onClick={() => void completeOrder(order)}>
                          Made
                        </Button>
                      </span>
                    );
                  },
                },
              ]}
            />
            <Notice tone="info" title="Production rule">
              The produced quantity can never pass the planned quantity. A partial entry keeps the
              order in progress; the last entry marks it done.
            </Notice>
          </TabsContent>

          <TabsContent value="boms" className="space-y-4 pt-3">
            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Name" className="min-w-44 flex-1">
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Gift box"
                    className="h-8 w-full text-xs"
                  />
                </Field>
                <Field label="Output item">
                  <Input
                    value={outputKey}
                    onChange={(event) => setOutputKey(event.target.value)}
                    className="h-8 w-32 text-xs"
                  />
                </Field>
                <Field label="Output quantity">
                  <Input
                    value={outputQty}
                    inputMode="decimal"
                    onChange={(event) => setOutputQty(event.target.value)}
                    className="h-8 w-24 text-xs"
                  />
                </Field>
              </div>
              <div className="space-y-2">
                {components.map((row, index) => (
                  <div key={index} className="flex items-end gap-2">
                    <Field label={`Component ${index + 1}`} className="min-w-40">
                      <Input
                        value={row.component_key}
                        onChange={(event) => setComponent(index, { component_key: event.target.value })}
                        className="h-8 w-48 text-xs"
                      />
                    </Field>
                    <Field label="Quantity">
                      <Input
                        value={row.qty}
                        inputMode="decimal"
                        onChange={(event) => setComponent(index, { qty: event.target.value })}
                        className="h-8 w-24 text-xs"
                      />
                    </Field>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8"
                      onClick={() =>
                        setComponents((rows) => rows.filter((_, position) => position !== index))
                      }
                      disabled={components.length === 1}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setComponents((rows) => [...rows, { component_key: "", qty: "" }])
                  }
                >
                  <Plus /> Add component
                </Button>
              </div>
              <Button size="sm" onClick={saveBom} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Save bill of materials
              </Button>
            </div>

            <DataTable
              rows={(boms.data?.rows ?? []) as unknown as Row[]}
              empty="No bill of materials yet."
              columns={[
                { key: "name", label: "Name" },
                { key: "output_key", label: "Output" },
                { key: "output_qty", label: "Output qty", numeric: true, render: (row) => formatNumber(row.output_qty) },
                { key: "line_count", label: "Components", numeric: true },
                {
                  key: "components",
                  label: "Components",
                  render: (row) => {
                    const bom = row as unknown as Bom;
                    return (
                      <span className="text-xs text-muted-foreground">
                        {(bom.components ?? [])
                          .map((line) => `${line.component_key} × ${line.qty}`)
                          .join(", ")}
                      </span>
                    );
                  },
                },
              ]}
            />
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Factory className="size-4" />
              Component stock is not changed by this screen; iTrade keeps the ledger.
            </div>
          </TabsContent>
        </Tabs>
      </ErpGate>
    </SectionCard>
  );
}
