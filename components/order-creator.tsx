"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Download } from "lucide-react";
import { toast } from "sonner";

import { NumberCell, Pager, openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, Field, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { calcReplenishment, formatMoney } from "@/lib/catalogue/retail-math";
import { requestApproval, updateItem, useCatalogueStore } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";

export default function OrderCreatorWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const [leadTime, setLeadTime] = useState(store.settings.leadTimeDays);
  const [safetyDays, setSafetyDays] = useState(store.settings.safetyDays);
  const [coverDays, setCoverDays] = useState(store.settings.coverDays);
  const [supplier, setSupplier] = useState("ALL");
  const [onlyNeedsOrder, setOnlyNeedsOrder] = useState(true);
  const [overrides, setOverrides] = useState<Record<string, number>>({});

  const suppliers = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) if (item.supplierName.trim()) set.add(item.supplierName.trim());
    return Array.from(set).sort();
  }, [items]);

  const plan = useMemo(() => {
    return items
      .filter((item) => supplier === "ALL" || (item.supplierName || "Unassigned") === supplier)
      .map((item) => {
        const stock = item.stock;
        const openPoQty = item.openPoQty;
        const dailySales = item.dailySales ?? (item.sales30d ? Number((item.sales30d / 30).toFixed(2)) : 0);
        const packSize = item.packSize > 0 ? item.packSize : 1;
        const moq = item.moq > 0 ? item.moq : 1;
        const calc = calcReplenishment({
          stock,
          openPoQty,
          dailySales,
          leadTimeDays: Math.max(0, leadTime),
          safetyDays: Math.max(0, safetyDays),
          coverDays: Math.max(1, coverDays),
          packSize,
          moq,
        });
        const finalQty = overrides[item.id] ?? calc.orderQty;
        return {
          item,
          stock,
          openPoQty,
          dailySales,
          packSize,
          moq,
          ...calc,
          finalQty,
          lineCost: item.cost !== null && item.cost > 0 ? finalQty * item.cost : null,
        };
      });
  }, [items, supplier, leadTime, safetyDays, coverDays, overrides]);

  const visible = useMemo(
    () => (onlyNeedsOrder ? plan.filter((row) => row.needsOrder || row.finalQty > 0) : plan),
    [plan, onlyNeedsOrder],
  );

  const paging = usePaged(visible, 30);
  const totalUnits = visible.reduce((sum, row) => sum + row.finalQty, 0);
  const totalCost = visible.reduce((sum, row) => sum + (row.lineCost ?? 0), 0);

  function submit() {
    const lines = visible.filter((row) => row.finalQty > 0).map((row) => ({ itemId: row.item.id, qty: row.finalQty }));
    if (lines.length === 0) {
      toast.error("No line has an order quantity.");
      return;
    }
    requestApproval({
      actionType: "Purchase Order",
      itemName: supplier === "ALL" ? "Multi-supplier draft" : supplier,
      previousValue: `${lines.length} draft lines`,
      newValue: `${totalUnits} units · ${formatMoney(totalCost)}`,
      reason: `Lead ${leadTime}d · safety ${safetyDays}d · cover ${coverDays}d`,
      requestedBy: store.role,
      payload: {
        kind: "po_submit",
        supplier: supplier === "ALL" ? "Multi-supplier draft" : supplier,
        totalUnits,
        totalCost,
        lines,
      },
    });
    toast.success("Purchase order sent to Approvals.");
  }

  function exportPo() {
    downloadCsv(
      "stk-adj-purchase-order-draft.csv",
      ["Supplier", "Item Number", "Barcode", "Item Name", "On Hand", "Open PO", "Sales 7d", "Sales 30d", "Daily Avg", "MOQ", "Pack Size", "Order Qty", "Unit Cost", "Est. Total"],
      visible
        .filter((row) => row.finalQty > 0)
        .map((row) => [
          row.item.supplierName || "Unassigned",
          row.item.itemNumber,
          row.item.barcode,
          row.item.name,
          row.stock,
          row.openPoQty,
          row.item.sales7d ?? "",
          row.item.sales30d ?? "",
          row.dailySales,
          row.moq,
          row.packSize,
          row.finalQty,
          row.item.cost ?? "",
          row.lineCost?.toFixed(2) ?? "",
        ]),
    );
  }

  function patchItem(item: Item, patch: Partial<Item>) {
    // Daily sales edits go through the catalogue store so the audit trail sees them.
    updateItem(item.id, patch, "Updated from Order Creator");
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Replenishment plan"
        description="Reorder point = daily sales × (lead time + safety days). Open POs are deducted and MOQ, pack size and cover days are enforced."
        actions={
          <>
            <Button size="sm" disabled={totalUnits === 0} onClick={submit}>
              <CheckCircle2 />
              Submit PO for approval
            </Button>
            <Button variant="outline" size="sm" disabled={totalUnits === 0} onClick={exportPo}>
              <Download />
              Export PO ({totalUnits} units)
            </Button>
          </>
        }
      >
        {items.length === 0 ? (
          <EmptyState>
            Import the masterlist, then add sales, supplier, MOQ and pack-size columns to plan orders.
            <span className="mt-2 block">
              <Button size="sm" onClick={() => openModule("catalogue")}>
                Open Catalogue
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-4">
              <Field label="Supplier">
                <Select value={supplier} onValueChange={setSupplier}>
                  <SelectTrigger className="h-8 w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All suppliers</SelectItem>
                    {suppliers.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {entry}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Lead time (days)">
                <Input className="h-8 w-24" inputMode="numeric" value={leadTime} onChange={(event) => setLeadTime(Number(event.target.value) || 0)} />
              </Field>
              <Field label="Safety days">
                <Input className="h-8 w-24" inputMode="numeric" value={safetyDays} onChange={(event) => setSafetyDays(Number(event.target.value) || 0)} />
              </Field>
              <Field label="Cover days">
                <Input className="h-8 w-24" inputMode="numeric" value={coverDays} onChange={(event) => setCoverDays(Number(event.target.value) || 1)} />
              </Field>
              <div className="flex items-center gap-2 pb-1">
                <Switch id="needs-order" checked={onlyNeedsOrder} onCheckedChange={setOnlyNeedsOrder} />
                <Label htmlFor="needs-order" className="text-xs">
                  Needs reorder only
                </Label>
              </div>
              <div className="ml-auto pb-1 text-xs text-muted-foreground">
                Draft total: <span className="font-semibold text-foreground">{formatMoney(totalCost)}</span>
              </div>
            </div>

            {visible.length === 0 ? (
              <EmptyState>No item needs a reorder with these settings.</EmptyState>
            ) : (
              <ScrollArea className="rounded-lg border border-border">
                <Table className="min-w-[1080px]">
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <TableHead>Item / supplier</TableHead>
                      <TableHead className="text-right">Stock / open PO</TableHead>
                      <TableHead className="text-right">7d / 30d / 90d</TableHead>
                      <TableHead className="text-right">Daily avg</TableHead>
                      <TableHead className="text-right">Cover / ROP</TableHead>
                      <TableHead className="text-right">MOQ / pack</TableHead>
                      <TableHead className="text-right">Order qty</TableHead>
                      <TableHead className="text-right">Est. cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paging.paged.map((row) => (
                      <TableRow key={row.item.id}>
                        <TableCell className="max-w-[240px]">
                          <span className="block truncate text-xs font-medium">{row.item.name}</span>
                          <span className="text-[11px] text-muted-foreground">{row.item.supplierName || "Unassigned"}</span>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          <span className={row.stock < 0 ? "font-semibold text-destructive" : ""}>{row.stock}</span>
                          <span className="block text-[11px] text-muted-foreground">open {row.openPoQty}</span>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {row.item.sales7d ?? "—"} / {row.item.sales30d ?? "—"} / {row.item.sales90d ?? "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Daily sales of ${row.item.name}`}
                            value={row.item.dailySales}
                            onChange={(value) => patchItem(row.item, { dailySales: value })}
                          />
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {row.daysOfCover === null ? "—" : `${row.daysOfCover.toFixed(1)}d`}
                          <span className="block text-[11px] text-muted-foreground">ROP {row.reorderPoint.toFixed(0)}</span>
                        </TableCell>
                        <TableCell className="text-right text-[11px] tabular-nums">
                          {row.moq} / {row.packSize}
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Order quantity for ${row.item.name}`}
                            value={row.finalQty}
                            onChange={(value) => setOverrides((current) => ({ ...current, [row.item.id]: Math.max(0, value ?? 0) }))}
                          />
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold tabular-nums">{formatMoney(row.lineCost)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
            )}
            <Pager page={paging.page} pageCount={paging.pageCount} total={paging.total} onPage={paging.setPage} />
          </>
        )}
      </SectionCard>
    </div>
  );
}
