"use client";

import { useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { toast } from "sonner";

import { NumberCell, Pager, openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import {
  calcBundleBreakSuggestions,
  calcMarginPct,
  findDuplicateBarcodes,
  findSimilarNames,
  formatMoney,
} from "@/lib/catalogue/retail-math";
import { requestApproval, updateItem, useCatalogueStore } from "@/lib/catalogue/store";
import type { Item, PackagingUnit } from "@/lib/catalogue/types";

type Tab = "all" | "missing_cost" | "missing_price" | "negative" | "bundle" | "duplicates" | "similar" | "conversion" | "barcodes";

const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All items" },
  { id: "missing_cost", label: "Missing cost" },
  { id: "missing_price", label: "Missing price" },
  { id: "negative", label: "Negative stock" },
  { id: "bundle", label: "Bundle break" },
  { id: "duplicates", label: "Duplicate barcodes" },
  { id: "similar", label: "Similar names" },
  { id: "conversion", label: "Conversion issues" },
  { id: "barcodes", label: "Barcode manager" },
];

export default function ItemFixerWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const [tab, setTab] = useState<Tab>("missing_cost");
  const [query, setQuery] = useState("");
  const [keepers, setKeepers] = useState<Record<string, string>>({});
  const [barcodeItemId, setBarcodeItemId] = useState("");
  const [newBarcode, setNewBarcode] = useState("");
  const [newUnit, setNewUnit] = useState<PackagingUnit>("OUTER");
  const [newFactor, setNewFactor] = useState("");

  const missingCost = useMemo(() => items.filter((item) => item.cost === null || item.cost <= 0), [items]);
  const missingPrice = useMemo(() => items.filter((item) => item.price === null || item.price <= 0), [items]);
  const negative = useMemo(() => items.filter((item) => item.stock < 0), [items]);
  const bundleBreaks = useMemo(() => calcBundleBreakSuggestions(items), [items]);
  const duplicateBarcodes = useMemo(() => Array.from(findDuplicateBarcodes(items).entries()), [items]);
  const similarNames = useMemo(() => Array.from(findSimilarNames(items).entries()), [items]);
  const barcodeRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (item.extraBarcodes.length === 0) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        item.barcode.toLowerCase().includes(needle) ||
        item.extraBarcodes.some((entry) => entry.barcode.toLowerCase().includes(needle))
      );
    });
  }, [items, query]);

  const conversion = useMemo(
    () => items.filter((item) => (item.outerStock > 0 && item.conversionFactor <= 1) || (item.packSize > 1 && item.conversionFactor <= 1)),
    [items],
  );

  const allRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.barcode.toLowerCase().includes(needle) ||
        item.itemNumber.toLowerCase().includes(needle),
    );
  }, [items, query]);

  const paging = usePaged(tab === "all" ? allRows : [], 40);

  function requestStockFix(item: Item, newStock: number) {
    requestApproval({
      actionType: "Stock Correction",
      itemName: item.name,
      previousValue: `${item.stock} pcs`,
      newValue: `${newStock} pcs`,
      reason: "Stock correction from Item Fixer",
      requestedBy: store.role,
      payload: { kind: "stock_fix", itemId: item.id, newStock },
    });
    toast.success("Stock correction sent to Approvals.");
  }

  function requestBundleBreak(item: Item, bundles: number) {
    requestApproval({
      actionType: "Bundle Break",
      itemName: item.name,
      previousValue: `${item.outerStock} outers · ${item.stock} pcs`,
      newValue: `${item.outerStock - bundles} outers · ${item.stock + bundles * Math.max(1, item.conversionFactor)} pcs`,
      reason: `Break ${bundles} outer(s) to clear negative PCS stock`,
      requestedBy: store.role,
      payload: { kind: "bundle_break", itemId: item.id, bundlesToBreak: bundles },
    });
    toast.success("Bundle break sent to Approvals.");
  }

  function requestMerge(keep: Item, remove: Item) {
    requestApproval({
      actionType: "Product Merge",
      itemName: keep.name,
      previousValue: remove.name,
      newValue: `${keep.name} (keep) · ${remove.barcode || "no barcode"} merged`,
      reason: "Duplicate detected in Item Fixer",
      requestedBy: store.role,
      payload: { kind: "merge", keepId: keep.id, removeId: remove.id },
    });
    toast.success("Merge sent to Approvals.");
  }

  function addBarcode() {
    const item = items.find((entry) => entry.id === barcodeItemId);
    const code = newBarcode.trim();
    const factor = Number(newFactor) || 1;
    if (!item) {
      toast.error("Choose an item first.");
      return;
    }
    if (!code) {
      toast.error("Enter the extra barcode.");
      return;
    }
    const clash = items.some(
      (entry) => entry.barcode === code || entry.extraBarcodes.some((relation) => relation.barcode === code),
    );
    if (clash) {
      toast.error("That barcode is already linked to an item.");
      return;
    }
    updateItem(
      item.id,
      { extraBarcodes: [...item.extraBarcodes, { barcode: code, unit: newUnit, conversionToBase: Math.max(1, factor) }] },
      `Barcode ${code} linked in Item Fixer`,
    );
    toast.success(`Barcode ${code} linked to ${item.name}.`);
    setNewBarcode("");
    setNewFactor("");
  }

  function removeBarcode(item: Item, barcode: string) {
    updateItem(
      item.id,
      { extraBarcodes: item.extraBarcodes.filter((relation) => relation.barcode !== barcode) },
      `Barcode ${barcode} unlinked in Item Fixer`,
    );
    toast.success("Barcode unlinked.");
  }

  function exportClean() {
    downloadCsv(
      "stk-adj-clean-masterlist.csv",
      ["Item Number", "Barcode", "Item Name", "Category", "Cost", "WAC", "Price", "GP %", "Stock", "Outer Stock", "PCS per Outer", "Supplier", "Issues"],
      items.map((item) => {
        const issues = [
          item.cost === null || item.cost <= 0 ? "missing cost" : "",
          item.price === null || item.price <= 0 ? "missing price" : "",
          item.stock < 0 ? "negative stock" : "",
          item.outerStock > 0 && item.conversionFactor <= 1 ? "bad conversion" : "",
        ].filter(Boolean);
        return [
          item.itemNumber,
          item.barcode,
          item.name,
          item.category,
          item.cost,
          item.wac,
          item.price,
          calcMarginPct(item.cost, item.price)?.toFixed(2) ?? "",
          item.stock,
          item.outerStock,
          item.conversionFactor,
          item.supplierName,
          issues.join("; "),
        ];
      }),
    );
  }

  function groupRows(entries: [string, Item[]][]) {
    return entries.filter(([key]) => {
      const needle = query.trim().toLowerCase();
      return !needle || key.toLowerCase().includes(needle);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Missing cost" value={missingCost.length.toLocaleString()} note="Blocks GP and repricing" />
        <StatCard label="Missing price" value={missingPrice.length.toLocaleString()} note="Cannot be sold or repriced" />
        <StatCard label="Negative stock" value={negative.length.toLocaleString()} note={`${bundleBreaks.length} can break outers`} />
        <StatCard label="Duplicate groups" value={`${duplicateBarcodes.length + similarNames.length}`} note="Check before merging" />
      </div>

      <SectionCard
        title="Item fixer"
        description="Data-quality work before pricing: costs, prices, stock, duplicate barcodes, packaging conversions and bundle breaks."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportClean} disabled={items.length === 0}>
              <Download />
              Clean masterlist CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => openModule("approvals")}>
              Approvals
            </Button>
          </>
        }
      >
        {items.length === 0 ? (
          <EmptyState>
            Import the masterlist to run the fixer.
            <span className="mt-2 block">
              <Button size="sm" onClick={() => openModule("catalogue")}>
                Open Catalogue
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search item, barcode or group" className="h-8 pl-8" />
              </div>
              <Select value={tab} onValueChange={(value) => setTab(value as Tab)}>
                <SelectTrigger className="h-8 w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TABS.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {tab === "all" ? (
              <>
                <ScrollArea className="max-h-[560px] rounded-lg border border-border">
                  <Table className="min-w-[980px]">
                    <TableHeader className="sticky top-0 z-10 bg-card">
                      <TableRow>
                        <TableHead>Item</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead className="text-right">Cost</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead className="text-right">GP %</TableHead>
                        <TableHead className="text-right">Stock</TableHead>
                        <TableHead className="text-right">Outer</TableHead>
                        <TableHead className="text-right">PCS/outer</TableHead>
                        <TableHead>Supplier</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paging.paged.map((item) => (
                        <TableRow key={item.id}>
                          <TableCell className="max-w-[240px]">
                            <span className="block truncate text-xs font-medium">{item.name}</span>
                            <span className="text-[11px] text-muted-foreground tabular-nums">{item.barcode}</span>
                          </TableCell>
                          <TableCell className="text-xs">{item.category || "—"}</TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Cost of ${item.name}`} value={item.cost} onChange={(value) => updateItem(item.id, { cost: value }, "Cost fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Price of ${item.name}`} value={item.price} onChange={(value) => updateItem(item.id, { price: value }, "Price fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">{calcMarginPct(item.cost, item.price)?.toFixed(1) ?? "—"}%</TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Stock of ${item.name}`} value={item.stock} onChange={(value) => updateItem(item.id, { stock: value ?? 0 }, "Stock fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Outer stock of ${item.name}`} value={item.outerStock} onChange={(value) => updateItem(item.id, { outerStock: value ?? 0 }, "Outer stock fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Conversion of ${item.name}`} value={item.conversionFactor} onChange={(value) => updateItem(item.id, { conversionFactor: Math.max(1, value ?? 1) }, "Conversion fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="max-w-[160px] truncate text-xs">{item.supplierName || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <ScrollBar orientation="horizontal" />
                </ScrollArea>
                <Pager page={paging.page} pageCount={paging.pageCount} total={paging.total} onPage={paging.setPage} />
              </>
            ) : null}

            {tab === "missing_cost" || tab === "missing_price" ? (
              (tab === "missing_cost" ? missingCost : missingPrice).length === 0 ? (
                <EmptyState>No item is missing this value.</EmptyState>
              ) : (
                <ScrollArea className="max-h-[520px] rounded-lg border border-border">
                  <Table className="min-w-[720px]">
                    <TableHeader className="sticky top-0 z-10 bg-card">
                      <TableRow>
                        <TableHead>Item</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead className="text-right">Cost</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead>Supplier</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(tab === "missing_cost" ? missingCost : missingPrice).map((item) => (
                        <TableRow key={item.id}>
                          <TableCell className="max-w-[240px]">
                            <span className="block truncate text-xs font-medium">{item.name}</span>
                            <span className="text-[11px] text-muted-foreground tabular-nums">{item.barcode}</span>
                          </TableCell>
                          <TableCell className="text-xs">{item.category || "—"}</TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Cost of ${item.name}`} value={item.cost} onChange={(value) => updateItem(item.id, { cost: value }, "Cost fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Price of ${item.name}`} value={item.price} onChange={(value) => updateItem(item.id, { price: value }, "Price fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="max-w-[160px] truncate text-xs">{item.supplierName || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <ScrollBar orientation="horizontal" />
                </ScrollArea>
              )
            ) : null}

            {tab === "negative" ? (
              negative.length === 0 ? (
                <EmptyState>No negative stock.</EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">PCS stock</TableHead>
                      <TableHead className="text-right">Outer stock</TableHead>
                      <TableHead className="text-right">Cost value</TableHead>
                      <TableHead className="w-64" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {negative.map((item) => {
                      const canBreak = item.outerStock > 0 && item.conversionFactor > 1;
                      return (
                        <TableRow key={item.id}>
                          <TableCell className="max-w-[240px]">
                            <span className="block truncate text-xs font-medium">{item.name}</span>
                            <span className="text-[11px] text-muted-foreground tabular-nums">{item.barcode}</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberCell ariaLabel={`Stock of ${item.name}`} value={item.stock} onChange={(value) => updateItem(item.id, { stock: value ?? 0 }, "Stock fixed in Item Fixer")} />
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">{item.outerStock}</TableCell>
                          <TableCell className="text-right text-xs tabular-nums">{formatMoney(item.cost ? Math.abs(item.stock) * item.cost : null)}</TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-1.5">
                              {canBreak ? (
                                <Button size="xs" variant="outline" onClick={() => requestBundleBreak(item, Math.min(item.outerStock, Math.ceil(Math.abs(item.stock) / item.conversionFactor)))}>
                                  Break {Math.min(item.outerStock, Math.ceil(Math.abs(item.stock) / item.conversionFactor))} outer(s)
                                </Button>
                              ) : null}
                              <Button size="xs" variant="ghost" onClick={() => requestStockFix(item, 0)}>
                                Request zero
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )
            ) : null}

            {tab === "bundle" ? (
              bundleBreaks.length === 0 ? (
                <EmptyState>No negative item can be fixed by breaking an outer.</EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">PCS stock</TableHead>
                      <TableHead className="text-right">Outer stock</TableHead>
                      <TableHead className="text-right">Break</TableHead>
                      <TableHead className="text-right">Pieces added</TableHead>
                      <TableHead className="text-right">New PCS stock</TableHead>
                      <TableHead className="text-right">Outers left</TableHead>
                      <TableHead className="text-right">Cost reconciled</TableHead>
                      <TableHead className="w-32" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bundleBreaks.map((suggestion) => (
                      <TableRow key={suggestion.item.id}>
                        <TableCell className="max-w-[220px]">
                          <span className="block truncate text-xs font-medium">{suggestion.item.name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">{suggestion.item.barcode}</span>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums text-destructive">{suggestion.item.stock}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{suggestion.item.outerStock}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{suggestion.bundlesToBreak}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{suggestion.piecesAdded}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{suggestion.resultingPcsStock}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{suggestion.remainingOuterStock}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatMoney(suggestion.totalCostReconciled)}</TableCell>
                        <TableCell>
                          <Button size="xs" onClick={() => requestBundleBreak(suggestion.item, suggestion.bundlesToBreak)}>
                            Request break
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
            ) : null}

            {tab === "duplicates" ? (
              groupRows(duplicateBarcodes).length === 0 ? (
                <EmptyState>No duplicate barcode groups.</EmptyState>
              ) : (
                <div className="space-y-3">
                  {groupRows(duplicateBarcodes).map(([barcode, group]) => {
                    const keeperId = keepers[`barcode:${barcode}`] ?? group[0].id;
                    return (
                      <div key={barcode} className="rounded-lg border border-border p-3">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <Badge variant="destructive">{barcode}</Badge>
                          <span className="text-xs text-muted-foreground">{group.length} records share this barcode</span>
                          <Select value={keeperId} onValueChange={(value) => setKeepers((current) => ({ ...current, [`barcode:${barcode}`]: value }))}>
                            <SelectTrigger className="ml-auto h-8 w-64">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {group.map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  Keep: {item.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button
                            size="xs"
                            onClick={() => {
                              const keeper = group.find((item) => item.id === keeperId) ?? group[0];
                              const other = group.find((item) => item.id !== keeper.id);
                              if (other) requestMerge(keeper, other);
                            }}
                          >
                            Request merge
                          </Button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {group.map((item) => (
                            <div key={item.id} className="rounded border border-border p-2 text-xs">
                              <p className="font-medium">{item.name}</p>
                              <p className="text-muted-foreground">
                                {item.itemNumber || "no item no"} · stock {item.stock} · {formatMoney(item.price)}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : null}

            {tab === "similar" ? (
              groupRows(similarNames).length === 0 ? (
                <EmptyState>No similar-name groups.</EmptyState>
              ) : (
                <div className="space-y-2">
                  {groupRows(similarNames).map(([name, group]) => (
                    <div key={name} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
                      <span className="min-w-[180px] text-xs font-medium">{group[0].name}</span>
                      <span className="text-xs text-muted-foreground">{group.length} records</span>
                      <Badge variant="secondary">{group.map((item) => item.barcode || "—").join(" · ")}</Badge>
                      <Button
                        size="xs"
                        className="ml-auto"
                        onClick={() => requestMerge(group[0], group[1])}
                      >
                        Request merge into first
                      </Button>
                    </div>
                  ))}
                </div>
              )
            ) : null}

            {tab === "barcodes" ? (
              <div className="space-y-3">
                <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_170px_130px_110px_auto]">
                  <Select value={barcodeItemId} onValueChange={setBarcodeItemId}>
                    <SelectTrigger className="h-8">
                      <SelectValue placeholder="Choose the item" />
                    </SelectTrigger>
                    <SelectContent>
                      {items.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input value={newBarcode} onChange={(event) => setNewBarcode(event.target.value)} placeholder="Extra barcode" className="h-8" />
                  <Select value={newUnit} onValueChange={(value) => setNewUnit(value as PackagingUnit)}>
                    <SelectTrigger className="h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(["PCS", "INNER", "OUTER", "KG", "BOX", "PACK"] as PackagingUnit[]).map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {unit}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input value={newFactor} onChange={(event) => setNewFactor(event.target.value)} placeholder="Qty per base" inputMode="numeric" className="h-8" />
                  <Button size="sm" onClick={addBarcode}>
                    Link barcode
                  </Button>
                </div>

                {barcodeRows.length === 0 ? (
                  <EmptyState>No extra barcode is linked yet. The primary barcode of every item still works in scans and imports.</EmptyState>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Item</TableHead>
                        <TableHead>Barcode</TableHead>
                        <TableHead>Unit</TableHead>
                        <TableHead className="text-right">Qty per base</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {barcodeRows.flatMap((item) =>
                        item.extraBarcodes.map((relation) => (
                          <TableRow key={`${item.id}:${relation.barcode}`}>
                            <TableCell className="max-w-[240px]">
                              <span className="block truncate text-xs font-medium">{item.name}</span>
                              <span className="text-[11px] text-muted-foreground tabular-nums">{item.barcode || "no base barcode"}</span>
                            </TableCell>
                            <TableCell className="text-xs tabular-nums">{relation.barcode}</TableCell>
                            <TableCell>
                              <Badge variant="secondary">{relation.unit}</Badge>
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{relation.conversionToBase}</TableCell>
                            <TableCell>
                              <Button size="xs" variant="ghost" className="ml-auto flex" onClick={() => removeBarcode(item, relation.barcode)}>
                                Unlink
                              </Button>
                            </TableCell>
                          </TableRow>
                        )),
                      )}
                    </TableBody>
                  </Table>
                )}
              </div>
            ) : null}

            {tab === "conversion" ? (
              conversion.length === 0 ? (
                <EmptyState>No packaging conversion issue.</EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Outer stock</TableHead>
                      <TableHead className="text-right">Pack size</TableHead>
                      <TableHead className="text-right">PCS per outer</TableHead>
                      <TableHead className="text-right">Cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {conversion.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="max-w-[240px]">
                          <span className="block truncate text-xs font-medium">{item.name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">{item.barcode}</span>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{item.outerStock}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{item.packSize}</TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Conversion of ${item.name}`}
                            value={item.conversionFactor}
                            onChange={(value) => updateItem(item.id, { conversionFactor: Math.max(1, value ?? 1) }, "Conversion fixed in Item Fixer")}
                          />
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatMoney(item.cost)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
            ) : null}
          </>
        )}
      </SectionCard>
    </div>
  );
}
