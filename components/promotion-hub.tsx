"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Download, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { openModule } from "@/components/catalogue-shared";
import { EmptyState, Field, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { calcMarginPct, formatMoney } from "@/lib/catalogue/retail-math";
import { requestApproval, useCatalogueStore } from "@/lib/catalogue/store";
import type { Item, PromoType } from "@/lib/catalogue/types";

const PROMO_TYPES: { value: PromoType; label: string }[] = [
  { value: "percent", label: "% off" },
  { value: "fixed", label: "Fixed AED off" },
  { value: "buy_x_get_y", label: "Buy X get Y (free item)" },
  { value: "bundle", label: "Bundle discount (%)" },
];

export default function PromotionHubWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const [campaignName, setCampaignName] = useState("Weekend Fresh & Pantry Promo");
  const [promoType, setPromoType] = useState<PromoType>("percent");
  const [discount, setDiscount] = useState(15);
  const [buyQty, setBuyQty] = useState(2);
  const [getQty, setGetQty] = useState(1);
  const [lift, setLift] = useState(40);
  const [days, setDays] = useState(7);
  const [promoIds, setPromoIds] = useState<string[]>([]);
  const [pickId, setPickId] = useState("");

  const pricedItems = useMemo(() => items.filter((item) => item.price !== null && item.price > 0), [items]);

  const rows = useMemo(() => {
    const disc = Math.max(0, discount || 0);
    const bx = Math.max(1, Math.round(buyQty || 1));
    const gy = Math.max(1, Math.round(getQty || 1));
    const increase = Math.max(0, lift || 0);
    const duration = Math.max(1, days || 1);

    return promoIds
      .map((id) => items.find((item) => item.id === id))
      .filter((item): item is Item => Boolean(item))
      .map((item) => {
        const basePrice = item.price ?? 0;
        const unitCost = item.cost ?? 0;
        let effective = basePrice;
        if (promoType === "percent" || promoType === "bundle") effective = Math.max(0, basePrice * (1 - disc / 100));
        else if (promoType === "fixed") effective = Math.max(0, basePrice - disc);
        else effective = (basePrice * bx) / (bx + gy);

        const promoGp = calcMarginPct(item.cost, effective);
        const baseDaily = item.dailySales ?? 2;
        const baselineUnits = Math.round(baseDaily * duration);
        const projectedUnits = Math.round(baseDaily * (1 + increase / 100) * duration);
        const baselineProfit = item.cost !== null ? (basePrice - unitCost) * baselineUnits : null;
        const revenue = effective * projectedUnits;
        const cogs = unitCost * projectedUnits;
        const profit = item.cost !== null ? revenue - cogs : null;
        return {
          item,
          effective,
          promoGp,
          projectedUnits,
          revenue,
          profit,
          incremental: profit !== null && baselineProfit !== null ? profit - baselineProfit : null,
          shortfall: projectedUnits - item.stock,
          belowCost: item.cost !== null && effective < item.cost,
        };
      });
  }, [items, promoIds, promoType, discount, buyQty, getQty, lift, days]);

  const totals = useMemo(
    () => ({
      revenue: rows.reduce((sum, row) => sum + row.revenue, 0),
      profit: rows.reduce((sum, row) => sum + (row.profit ?? 0), 0),
      incremental: rows.reduce((sum, row) => sum + (row.incremental ?? 0), 0),
      belowCost: rows.filter((row) => row.belowCost).length,
      shortfall: rows.filter((row) => row.shortfall > 0).length,
    }),
    [rows],
  );

  function addItem() {
    const target = pickId || pricedItems.find((item) => !promoIds.includes(item.id))?.id;
    if (!target || promoIds.includes(target)) return;
    setPromoIds((current) => [...current, target]);
    setPickId("");
  }

  function submit() {
    if (rows.length === 0) {
      toast.error("Add at least one item to the campaign.");
      return;
    }
    requestApproval({
      actionType: "Promotion Activation",
      itemName: campaignName,
      previousValue: "Regular shelf prices",
      newValue: `${promoType} · ${rows.length} items`,
      reason: `Lift ${lift}% over ${days} days · incremental GP ${formatMoney(totals.incremental)}`,
      requestedBy: store.role,
      payload: { kind: "promo_activate", campaignName, itemCount: rows.length, itemIds: rows.map((row) => row.item.id) },
    });
    toast.success("Promotion sent to Approvals.");
  }

  function exportPlan() {
    downloadCsv(
      "stk-adj-promotion-plan.csv",
      ["Campaign", "Type", "Barcode", "Item Name", "Regular Price", "Promo Price", "Cost", "Promo GP %", "Projected Units", "Promo Revenue", "Promo GP", "Incremental GP", "Stock Shortfall"],
      rows.map((row) => [
        campaignName,
        promoType,
        row.item.barcode,
        row.item.name,
        row.item.price,
        row.effective.toFixed(2),
        row.item.cost,
        row.promoGp?.toFixed(2) ?? "",
        row.projectedUnits,
        row.revenue.toFixed(2),
        row.profit?.toFixed(2) ?? "",
        row.incremental?.toFixed(2) ?? "",
        row.shortfall,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Promo net revenue" value={formatMoney(totals.revenue)} />
        <StatCard label="Promotional GP" value={formatMoney(totals.profit)} />
        <StatCard label="Incremental GP" value={`${totals.incremental >= 0 ? "+" : ""}${formatMoney(totals.incremental)}`} note="against the baseline" />
        <StatCard label="Below cost" value={totals.belowCost.toLocaleString()} note="items with a loss price" />
        <StatCard label="Stock shortfall" value={totals.shortfall.toLocaleString()} note="items that cannot cover demand" />
      </div>

      <SectionCard
        title="Promotion simulator"
        description="Evaluate a campaign on incremental gross profit, not only on sales growth. Buy X get Y allocates the free-item cost."
        actions={
          <>
            <Button size="sm" disabled={rows.length === 0} onClick={submit}>
              <CheckCircle2 />
              Submit for approval
            </Button>
            <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportPlan}>
              <Download />
              Export CSV
            </Button>
          </>
        }
      >
        {items.length === 0 ? (
          <EmptyState>
            Import the masterlist to plan a promotion.
            <span className="mt-2 block">
              <Button size="sm" onClick={() => openModule("catalogue")}>
                Open Catalogue
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Campaign" className="min-w-[220px]">
                <Input value={campaignName} onChange={(event) => setCampaignName(event.target.value)} className="h-8" />
              </Field>
              <Field label="Type">
                <Select value={promoType} onValueChange={(value) => setPromoType(value as PromoType)}>
                  <SelectTrigger className="h-8 w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROMO_TYPES.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {promoType === "buy_x_get_y" ? (
                <>
                  <Field label="Buy X">
                    <Input className="h-8 w-20" inputMode="numeric" value={buyQty} onChange={(event) => setBuyQty(Number(event.target.value) || 1)} />
                  </Field>
                  <Field label="Get Y free">
                    <Input className="h-8 w-20" inputMode="numeric" value={getQty} onChange={(event) => setGetQty(Number(event.target.value) || 1)} />
                  </Field>
                </>
              ) : (
                <Field label="Discount">
                  <Input className="h-8 w-24" inputMode="decimal" value={discount} onChange={(event) => setDiscount(Number(event.target.value) || 0)} />
                </Field>
              )}
              <Field label="Expected lift %">
                <Input className="h-8 w-24" inputMode="decimal" value={lift} onChange={(event) => setLift(Number(event.target.value) || 0)} />
              </Field>
              <Field label="Days">
                <Input className="h-8 w-20" inputMode="numeric" value={days} onChange={(event) => setDays(Number(event.target.value) || 1)} />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={pickId} onValueChange={setPickId}>
                <SelectTrigger className="h-8 w-80">
                  <SelectValue placeholder="Select a product to add" />
                </SelectTrigger>
                <SelectContent>
                  {pricedItems
                    .filter((item) => !promoIds.includes(item.id))
                    .map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name} — {formatMoney(item.price)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={addItem} disabled={pricedItems.length === 0}>
                <Plus />
                Add to campaign
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setPromoIds(
                    items
                      .filter((item) => item.expiryDays !== null && item.expiryDays <= store.settings.expiryWarningDays)
                      .slice(0, 40)
                      .map((item) => item.id),
                  )
                }
                disabled={items.length === 0}
              >
                Add near-expiry items
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPromoIds([])} disabled={promoIds.length === 0}>
                Clear campaign
              </Button>
            </div>

            {rows.length === 0 ? (
              <EmptyState>Add products to simulate the campaign.</EmptyState>
            ) : (
              <ScrollArea className="rounded-lg border border-border">
                <Table className="min-w-[980px]">
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Regular</TableHead>
                      <TableHead className="text-right">Promo price</TableHead>
                      <TableHead className="text-right">Promo GP</TableHead>
                      <TableHead className="text-right">Proj. units</TableHead>
                      <TableHead className="text-right">Stock check</TableHead>
                      <TableHead className="text-right">Incremental GP</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.item.id}>
                        <TableCell className="max-w-[240px]">
                          <span className="block truncate text-xs font-medium">{row.item.name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">{row.item.barcode}</span>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatMoney(row.item.price)}</TableCell>
                        <TableCell className="text-right text-xs font-semibold tabular-nums">{formatMoney(row.effective)}</TableCell>
                        <TableCell className={`text-right text-xs tabular-nums ${row.belowCost ? "text-destructive" : ""}`}>
                          {row.promoGp === null ? "—" : `${row.promoGp.toFixed(1)}%`}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{row.projectedUnits}</TableCell>
                        <TableCell className="text-right text-xs">
                          {row.shortfall > 0 ? (
                            <Badge variant="destructive">Short {row.shortfall}</Badge>
                          ) : (
                            <Badge variant="secondary">Covered</Badge>
                          )}
                        </TableCell>
                        <TableCell className={`text-right text-xs font-semibold tabular-nums ${(row.incremental ?? 0) < 0 ? "text-destructive" : ""}`}>
                          {row.incremental === null ? "—" : `${row.incremental >= 0 ? "+" : "−"}${formatMoney(Math.abs(row.incremental))}`}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${row.item.name} from the campaign`}
                            onClick={() => setPromoIds((current) => current.filter((id) => id !== row.item.id))}
                          >
                            <Trash2 />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
            )}
          </>
        )}
      </SectionCard>
    </div>
  );
}
