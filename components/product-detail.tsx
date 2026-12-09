"use client";

import { useMemo, useState } from "react";
import { ImagePlus, Tag, TrendingDown, TrendingUp } from "lucide-react";
import { toast } from "sonner";

import { ImageFixDialog } from "@/components/image-fix-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  calcCompetitorStats,
  calcMarginPct,
  calcProposedPrice,
  calcReplenishment,
  formatMoney,
  STRATEGY_LABEL,
} from "@/lib/catalogue/retail-math";
import { resolveRule } from "@/lib/catalogue/pricing-rules";
import { requestApproval, updateItem, useCatalogueStore } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-semibold tabular-nums">{value}</p>
      {sub ? <p className="mt-0.5 text-[10px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-0.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="text-right text-xs font-medium tabular-nums">{value}</span>
    </div>
  );
}

function Panel({ title, description, children, action }: { title: string; description?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold">{title}</p>
          {description ? <p className="text-[11px] text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

export function ProductDetailDialog({ item, onClose }: { item: Item | null; onClose: () => void }) {
  if (!item) return null;
  return <ProductDetailBody key={item.id} item={item} onClose={onClose} />;
}

function ProductDetailBody({ item, onClose }: { item: Item; onClose: () => void }) {
  const store = useCatalogueStore();
  const [fixOpen, setFixOpen] = useState(false);
  const [draftPrice, setDraftPrice] = useState(item.price === null ? "" : String(item.price));
  const [draftCost, setDraftCost] = useState(item.cost === null ? "" : String(item.cost));
  const [draftStock, setDraftStock] = useState(String(item.stock));

  const rule = useMemo(() => resolveRule(store.rules, item.category), [store.rules, item.category]);
  const competitor = useMemo(() => calcCompetitorStats(item), [item]);

  const gp = calcMarginPct(item.cost, item.price);
  const proposal = calcProposedPrice({
    cost: item.cost,
    targetMarginPct: rule.targetGpPct,
    minMarginPct: rule.minGpPct,
    maxMarginPct: rule.maxGpPct,
    rounding: "0.95",
    competitorMin: competitor.min,
    isKvi: item.isKvi,
    strategy: rule.strategy,
    undercutPct: rule.undercutPct,
    currentPrice: item.price,
    maxChangePct: rule.maxChangePct,
  });
  const cover = (item.dailySales ?? 0) > 0 ? Math.max(0, item.stock) / (item.dailySales as number) : null;
  const stockValue = item.cost && item.stock > 0 ? item.stock * item.cost : null;
  const monthlyRevenue = item.sales30d && item.price ? item.sales30d * item.price : null;
  const monthlyGp = item.sales30d && item.price !== null && item.cost !== null ? item.sales30d * (item.price - item.cost) : null;
  const replenishment = calcReplenishment({
    stock: item.stock,
    openPoQty: item.openPoQty,
    dailySales: item.dailySales ?? 0,
    leadTimeDays: store.settings.leadTimeDays,
    safetyDays: store.settings.safetyDays,
    coverDays: store.settings.coverDays,
    packSize: item.packSize,
    moq: item.moq,
  });
  const history = store.audit.filter((entry) => entry.itemName === item.name).slice(0, 8);
  const competitors = Object.entries(item.competitorPrices).sort((a, b) => a[1] - b[1]);
  const maxCompetitor = competitors.reduce((max, [, price]) => Math.max(max, price), 0);

  const tags: { label: string; variant: "secondary" | "outline" | "destructive" }[] = [];
  if (item.isKvi) tags.push({ label: "KVI", variant: "secondary" });
  if (gp !== null && gp < rule.minGpPct) tags.push({ label: `Below ${rule.minGpPct}% floor`, variant: "destructive" });
  if (item.stock < 0) tags.push({ label: "Negative stock", variant: "destructive" });
  if (cover !== null && cover < store.settings.lowCoverDays) tags.push({ label: `${cover.toFixed(1)}d cover`, variant: "outline" });
  if (item.expiryDays !== null && item.expiryDays <= store.settings.expiryWarningDays) tags.push({ label: `Expiry ${item.expiryDays}d`, variant: "outline" });
  if (!item.imageUrl) tags.push({ label: "No image", variant: "outline" });

  const pricingDirty =
    Number(draftPrice || NaN) !== (item.price ?? NaN) ||
    Number(draftCost || NaN) !== (item.cost ?? NaN) ||
    Number(draftStock || NaN) !== item.stock;

  function savePricing() {
    if (!item) return;
    const patch: Partial<Item> = {};
    const price = draftPrice.trim() === "" ? null : Number(draftPrice);
    const cost = draftCost.trim() === "" ? null : Number(draftCost);
    const stock = Number(draftStock);
    if (price !== item.price) patch.price = price;
    if (cost !== item.cost) {
      patch.cost = cost;
      patch.wac = cost;
    }
    if (stock !== item.stock) patch.stock = stock;
    if (Object.keys(patch).length === 0) return;
    updateItem(item.id, patch, "Product detail edit");
    toast.success("Pricing saved with an audit entry.");
  }

  function sendForApproval() {
    if (!item || proposal.price === null || item.price === null || proposal.price === item.price) return;
    requestApproval({
      actionType: "Selling Price Change",
      itemName: item.name,
      previousValue: formatMoney(item.price),
      newValue: formatMoney(proposal.price),
      reason: proposal.explanation,
      requestedBy: store.role,
      payload: { kind: "price_update", updates: [{ id: item.id, newPrice: proposal.price }] },
    });
    toast.success("Price change sent to Approvals.");
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{item.name}</DialogTitle>
            <DialogDescription>
              {item.itemNumber ? `${item.itemNumber} · ` : ""}
              {item.barcode} · {item.category || "Uncategorised"}
            </DialogDescription>
          </DialogHeader>

          <ScrollArea className="max-h-[70vh] pr-3">
            <div className="space-y-3">
              <div className="flex flex-col gap-3 rounded-lg border border-border p-3 md:flex-row">
                <div className="flex size-[150px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.imageUrl} alt={item.name} className="size-full object-contain p-2" />
                  ) : (
                    <span className="flex flex-col items-center gap-1 text-[11px] text-muted-foreground">
                      <ImagePlus className="size-5" />
                      No image
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {tags.length === 0 ? <Badge variant="secondary">Healthy</Badge> : tags.map((tag) => <Badge key={tag.label} variant={tag.variant}>{tag.label}</Badge>)}
                    </div>
                    <div className="flex gap-1">
                      <Button size="xs" variant="outline" onClick={() => setFixOpen(true)}>
                        <ImagePlus />
                        Fix image
                      </Button>
                      <Button size="xs" disabled={proposal.price === null || item.price === null || proposal.price === item.price} onClick={sendForApproval}>
                        <Tag />
                        Request {formatMoney(proposal.price)}
                      </Button>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-5 sm:grid-cols-3">
                    <Row label="Brand" value={item.brand || "—"} />
                    <Row label="Supplier" value={item.supplierName || "—"} />
                    <Row label="Base unit" value={item.baseUnit} />
                    <Row label="Conversion" value={item.conversionFactor} />
                    <Row label="Pack size" value={item.packSize} />
                    <Row label="MOQ" value={item.moq} />
                    <Row label="Open PO" value={item.openPoQty} />
                    <Row label="Expiry" value={item.expiryDays === null ? "—" : `${item.expiryDays} days`} />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
                <Stat label="Selling price" value={formatMoney(item.price)} sub={`${rule.category} target ${rule.targetGpPct}% GP`} />
                <Stat label="Gross profit" value={gp === null ? "—" : `${gp.toFixed(1)}%`} sub={`Floor ${rule.minGpPct}% · ceiling ${rule.maxGpPct}%`} />
                <Stat label="Stock cover" value={cover === null ? "—" : `${cover.toFixed(1)} days`} sub={`${item.stock} ${item.baseUnit} on hand`} />
                <Stat
                  label="Price index"
                  value={competitor.priceIndex === null ? "—" : competitor.priceIndex.toFixed(0)}
                  sub={competitor.min === null ? "No competitor prices" : `Lowest ${formatMoney(competitor.min)} · ${competitor.minCompetitor}`}
                />
                <Stat label="30-day revenue" value={formatMoney(monthlyRevenue)} sub={monthlyGp === null ? "No sales history" : `${formatMoney(monthlyGp)} gross profit`} />
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <Panel
                  title="Pricing intelligence"
                  description={`${STRATEGY_LABEL[proposal.strategy]} · ${rule.targetGpPct}% target, ${rule.minGpPct}% floor, max ${rule.maxChangePct}% move`}
                >
                  <div className="mb-2 flex items-end justify-between gap-3 rounded-lg border border-border bg-secondary/40 px-3 py-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Recommended</p>
                      <p className="text-lg font-bold tabular-nums">{formatMoney(proposal.price)}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {proposal.gpPct === null ? "—" : `${proposal.gpPct.toFixed(1)}% GP`} ·{" "}
                        {proposal.price !== null && item.price !== null
                          ? proposal.price > item.price
                            ? `+${formatMoney(proposal.price - item.price)}`
                            : proposal.price < item.price
                              ? `−${formatMoney(item.price - proposal.price)}`
                              : "no change"
                          : "—"}
                      </p>
                    </div>
                    {proposal.guardrail !== "none" ? <Badge variant="outline">{proposal.guardrail.replace("_", " ")}</Badge> : null}
                  </div>
                  <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">{proposal.explanation}</p>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-muted-foreground">Selling price</span>
                      <Input value={draftPrice} onChange={(event) => setDraftPrice(event.target.value)} inputMode="decimal" className="h-8" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-muted-foreground">Unit cost</span>
                      <Input value={draftCost} onChange={(event) => setDraftCost(event.target.value)} inputMode="decimal" className="h-8" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-muted-foreground">Stock</span>
                      <Input value={draftStock} onChange={(event) => setDraftStock(event.target.value)} inputMode="numeric" className="h-8" />
                    </label>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[10px] text-muted-foreground">
                      GP after edit: {calcMarginPct(cost(draftCost), cost(draftPrice)) === null ? "—" : `${(calcMarginPct(cost(draftCost), cost(draftPrice)) as number).toFixed(1)}%`}
                    </span>
                    <Button size="xs" disabled={!pricingDirty} onClick={savePricing}>
                      Save pricing
                    </Button>
                  </div>
                </Panel>

                <Panel
                  title="Market position"
                  description={competitors.length === 0 ? "No competitor survey for this item" : `${competitors.length} competitor prices · index ${competitor.priceIndex?.toFixed(0) ?? "—"}`}
                >
                  {competitors.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-[11px] text-muted-foreground">
                      No competitor prices recorded for this item.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {competitors.map(([name, price]) => {
                        const width = maxCompetitor > 0 ? Math.max(6, Math.round((price / maxCompetitor) * 100)) : 6;
                        const gap = item.price && item.price > 0 ? ((item.price - price) / price) * 100 : null;
                        return (
                          <div key={name}>
                            <div className="flex items-baseline justify-between text-[11px]">
                              <span className="font-medium">{name}</span>
                              <span className="tabular-nums text-muted-foreground">{formatMoney(price)}</span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                              <div className={`h-full rounded-full ${item.price !== null && item.price <= price ? "bg-success" : "bg-warning"}`} style={{ width: `${width}%` }} />
                            </div>
                            {gap !== null ? (
                              <p className={`mt-0.5 flex items-center gap-1 text-[10px] ${gap > 0 ? "text-destructive" : "text-success"}`}>
                                {gap > 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                                {gap > 0 ? `${gap.toFixed(1)}% above` : `${Math.abs(gap).toFixed(1)}% below`} this competitor
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                      <div className="grid grid-cols-3 gap-2 border-t border-border pt-2 text-[11px]">
                        <div>
                          <p className="text-muted-foreground">Lowest</p>
                          <p className="font-semibold tabular-nums">{formatMoney(competitor.min)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Average</p>
                          <p className="font-semibold tabular-nums">{formatMoney(competitor.avg)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Our gap</p>
                          <p className="font-semibold tabular-nums">{competitor.gapPct === null ? "—" : `${competitor.gapPct > 0 ? "+" : ""}${competitor.gapPct.toFixed(1)}%`}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </Panel>

                <Panel title="Stock and demand" description="Velocity, cover and the next replenishment suggestion">
                  <div className="grid grid-cols-3 gap-2">
                    <Stat label="On hand" value={`${item.stock}`} sub={item.baseUnit} />
                    <Stat label="Outer stock" value={`${item.outerStock}`} sub="Outer units" />
                    <Stat label="Open PO" value={`${item.openPoQty}`} sub="Incoming" />
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <Stat label="7 day" value={item.sales7d === null ? "—" : `${item.sales7d}`} sub="Units" />
                    <Stat label="30 day" value={item.sales30d === null ? "—" : `${item.sales30d}`} sub="Units" />
                    <Stat label="90 day" value={item.sales90d === null ? "—" : `${item.sales90d}`} sub="Units" />
                  </div>
                  <div className="mt-2">
                    <Row label="Daily velocity" value={item.dailySales ? `${item.dailySales.toFixed(1)} / day` : "—"} />
                    <Row label="Days of cover" value={cover === null ? "—" : `${cover.toFixed(1)} days`} />
                    <Row label="Stock value at cost" value={formatMoney(stockValue)} />
                    <Row label="Suggested order" value={replenishment.needsOrder ? `${replenishment.orderQty} ${item.baseUnit}` : "Covered"} />
                    <Row label="Reorder point" value={`${Math.round(replenishment.reorderPoint)}`} />
                  </div>
                </Panel>

                <Panel title="Record and activity" description="Where the image came from and who changed what">
                  <Row label="Image source" value={item.imageSource || "—"} />
                  <Row label="Image match" value={item.imageConfidence === null ? "—" : `${item.imageConfidence}%`} />
                  <Row label="Stored barcodes" value={`${1 + item.extraBarcodes.length}`} />
                  {item.extraBarcodes.length > 0 ? (
                    <div className="mt-1 rounded border border-border bg-secondary/40 p-2">
                      {item.extraBarcodes.map((relation) => (
                        <p key={relation.barcode} className="text-[10px] text-muted-foreground">
                          {relation.unit}: {relation.barcode} (×{relation.conversionToBase})
                        </p>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-2 space-y-1.5 border-t border-border pt-2">
                    {history.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">No activity recorded for this item yet.</p>
                    ) : (
                      history.map((entry) => (
                        <div key={entry.id} className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-medium">{entry.action}</p>
                            <p className="truncate text-[10px] text-muted-foreground">
                              {entry.module} · {entry.userRole}
                              {entry.reason ? ` · ${entry.reason}` : ""}
                            </p>
                          </div>
                          <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{entry.timestamp}</span>
                        </div>
                      ))
                    )}
                  </div>
                </Panel>
              </div>
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>

      <ImageFixDialog item={fixOpen ? item : null} onClose={() => setFixOpen(false)} />
    </>
  );
}

function cost(value: string): number | null {
  const number = Number(value);
  return value.trim() === "" || !Number.isFinite(number) ? null : number;
}
