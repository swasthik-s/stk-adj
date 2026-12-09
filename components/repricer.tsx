"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Download, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { NumberCell, Pager, formatDateTime, openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import {
  DEFAULT_MAX_CHANGE_PCT,
  DEFAULT_STRATEGY,
  DEFAULT_UNDERCUT_PCT,
  categoriesOf,
  resolveRule,
  ruleCoverage,
  syncRulesWithCategories,
} from "@/lib/catalogue/pricing-rules";
import {
  STRATEGY_LABEL,
  calcCompetitorStats,
  calcMarginPct,
  calcProposedPrice,
  formatMoney,
} from "@/lib/catalogue/retail-math";
import { requestApproval, setRules, useCatalogueStore } from "@/lib/catalogue/store";
import type { CategoryPricingRule, PricingStrategy, RoundingRule } from "@/lib/catalogue/types";

const ROUNDING: { value: RoundingRule; label: string }[] = [
  { value: "none", label: "Exact (.00)" },
  { value: "0.25", label: "Nearest .25" },
  { value: "0.50", label: "Nearest .50" },
  { value: "0.95", label: "End in .95" },
  { value: "0.99", label: "End in .99" },
];

const STRATEGIES: { value: PricingStrategy; label: string }[] = [
  { value: "margin", label: "Target margin" },
  { value: "match_min", label: "Match lowest competitor" },
  { value: "undercut", label: "Undercut competitor" },
  { value: "premium", label: "Premium over competitor" },
  { value: "hold", label: "Hold shelf price" },
];

export default function RepricerWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const [useCategoryRules, setUseCategoryRules] = useState(true);
  const [globalTarget, setGlobalTarget] = useState("22");
  const [globalMin, setGlobalMin] = useState("10");
  const [globalStrategy, setGlobalStrategy] = useState<PricingStrategy>("margin");
  const [rounding, setRounding] = useState<RoundingRule>("0.95");
  const [changeGuardrail, setChangeGuardrail] = useState(DEFAULT_MAX_CHANGE_PCT);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [kviOnly, setKviOnly] = useState(false);
  const [competitorOnly, setCompetitorOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [ruleQuery, setRuleQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const categories = useMemo(() => categoriesOf(items), [items]);
  const coveredRules = useMemo(() => syncRulesWithCategories(store.rules, categories), [store.rules, categories]);
  const coverage = useMemo(() => ruleCoverage(coveredRules, categories), [coveredRules, categories]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items
      .filter((item) => {
        if (item.cost === null || item.cost <= 0) return false;
        if (categoryFilter !== "ALL" && item.category.trim() !== categoryFilter) return false;
        if (kviOnly && !item.isKvi) return false;
        if (competitorOnly && Object.keys(item.competitorPrices).length === 0) return false;
        if (!needle) return true;
        return item.name.toLowerCase().includes(needle) || item.barcode.toLowerCase().includes(needle);
      })
      .map((item) => {
        const rule = useCategoryRules
          ? resolveRule(coveredRules, item.category)
          : {
              category: item.category,
              targetGpPct: Number(globalTarget) || 20,
              minGpPct: Number(globalMin) || 10,
              maxGpPct: 65,
              strategy: globalStrategy,
              undercutPct: DEFAULT_UNDERCUT_PCT,
              maxChangePct: changeGuardrail,
            };
        const competitor = calcCompetitorStats(item);
        const recommendation = calcProposedPrice({
          cost: item.cost,
          targetMarginPct: rule.targetGpPct,
          minMarginPct: rule.minGpPct,
          maxMarginPct: rule.maxGpPct,
          rounding,
          competitorMin: competitor.min,
          isKvi: item.isKvi,
          strategy: rule.strategy,
          undercutPct: rule.undercutPct,
          currentPrice: item.price,
          maxChangePct: rule.maxChangePct ?? changeGuardrail,
        });
        const currentGp = calcMarginPct(item.cost, item.price);
        const delta =
          recommendation.price !== null && item.price !== null ? recommendation.price - item.price : null;
        const daily = item.dailySales ?? 0;
        const position: "Cheapest" | "At market" | "Above market" | "—" =
          competitor.min === null || item.price === null
            ? "—"
            : item.price <= competitor.min * 0.999
              ? "Cheapest"
              : competitor.avg !== null && item.price <= competitor.avg * 1.02
                ? "At market"
                : "Above market";
        return {
          item,
          rule,
          competitor,
          currentGp,
          proposed: recommendation.price,
          proposedGp: recommendation.gpPct,
          guardrail: recommendation.guardrail,
          explanation: recommendation.explanation,
          strategy: recommendation.strategy,
          belowFloor: currentGp !== null && currentGp < rule.minGpPct,
          delta,
          position,
          monthlyDelta: delta !== null && daily > 0 ? delta * daily * 30 : null,
        };
      });
  }, [items, categoryFilter, kviOnly, competitorOnly, useCategoryRules, coveredRules, globalTarget, globalMin, globalStrategy, rounding, changeGuardrail, query]);

  const paging = usePaged(rows, 25);

  const summary = useMemo(() => {
    const now: number[] = [];
    const after: number[] = [];
    let belowFloor = 0;
    let monthlyDelta = 0;
    let withCompetitor = 0;
    let cheapest = 0;
    let moves = 0;
    for (const row of rows) {
      if (row.currentGp !== null) now.push(row.currentGp);
      if (row.proposedGp !== null) after.push(row.proposedGp);
      if (row.belowFloor) belowFloor += 1;
      if (row.monthlyDelta !== null) monthlyDelta += row.monthlyDelta;
      if (row.competitor.min !== null) withCompetitor += 1;
      if (row.position === "Cheapest") cheapest += 1;
      if (row.delta !== null && row.delta !== 0) moves += 1;
    }
    const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
    return { avgNow: average(now), avgAfter: average(after), belowFloor, monthlyDelta, withCompetitor, cheapest, moves };
  }, [rows]);

  const visibleRules = useMemo(() => {
    const needle = ruleQuery.trim().toLowerCase();
    return coveredRules
      .filter((rule) => rule.category.toLowerCase().includes(needle))
      .sort((a, b) => a.category.localeCompare(b.category));
  }, [coveredRules, ruleQuery]);

  function updateRule(category: string, patch: Partial<CategoryPricingRule>) {
    const exists = store.rules.some((rule) => rule.category === category);
    if (!exists) {
      setRules([...store.rules, { ...resolveRule(store.rules, category), ...patch }]);
      return;
    }
    setRules(store.rules.map((rule) => (rule.category === category ? { ...rule, ...patch } : rule)));
  }

  function submit(ids: Set<string>) {
    const updates = rows
      .filter((row) => ids.has(row.item.id) && row.proposed !== null)
      .map((row) => ({ id: row.item.id, newPrice: row.proposed as number }));
    if (updates.length === 0) {
      toast.error("No item with a recommendation is selected.");
      return;
    }
    requestApproval({
      actionType: "Selling Price Change",
      itemName: `${updates.length} items`,
      previousValue: "Current shelf prices",
      newValue: `Repriced with ${useCategoryRules ? "category rules" : `${globalTarget}% global GP`}`,
      reason: `Repricer batch · rounding ${rounding} · guardrail ${useCategoryRules ? "per category" : `${changeGuardrail}%`}`,
      requestedBy: store.role,
      payload: { kind: "price_update", updates },
    });
    setSelected(new Set());
    toast.success(`${updates.length} price changes sent to Approvals.`);
  }

  function exportSheet() {
    downloadCsv(
      "stk-adj-price-sheet.csv",
      ["Item Number", "Barcode", "Item Name", "Category", "KVI", "Strategy", "Cost", "WAC", "Current Price", "Current GP %", "Lowest Competitor", "Competitor Avg", "Price Index", "Position", "Recommended Price", "Expected GP %", "Delta", "Monthly GP Impact", "Guardrail", "Explanation"],
      rows.map((row) => [
        row.item.itemNumber,
        row.item.barcode,
        row.item.name,
        row.item.category,
        row.item.isKvi ? "Yes" : "No",
        STRATEGY_LABEL[row.strategy],
        row.item.cost,
        row.item.wac,
        row.item.price,
        row.currentGp?.toFixed(2) ?? "",
        row.competitor.min !== null ? `${row.competitor.minCompetitor} (${row.competitor.min.toFixed(2)})` : "",
        row.competitor.avg?.toFixed(2) ?? "",
        row.competitor.priceIndex?.toFixed(1) ?? "",
        row.position,
        row.proposed,
        row.proposedGp?.toFixed(2) ?? "",
        row.delta?.toFixed(2) ?? "",
        row.monthlyDelta?.toFixed(2) ?? "",
        row.guardrail,
        row.explanation,
      ]),
    );
  }

  if (items.length === 0) {
    return (
      <SectionCard title="Repricer" description="Import the masterlist to price the catalogue.">
        <EmptyState>Import a masterlist in Catalogue &amp; item master to open the Repricer.</EmptyState>
        <Button size="sm" onClick={() => openModule("catalogue")}>
          Open Catalogue
        </Button>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Priced items" value={rows.length.toLocaleString()} note={`${summary.moves} price moves proposed`} />
        <StatCard
          label="Average GP"
          value={summary.avgNow === null ? "—" : `${summary.avgNow.toFixed(1)}%`}
          note={summary.avgAfter === null ? "—" : `→ ${summary.avgAfter.toFixed(1)}% after repricing`}
        />
        <StatCard label="Below category floor" value={summary.belowFloor.toLocaleString()} note={`${coverage.covered}/${coverage.total} categories have a rule`} />
        <StatCard
          label="Monthly GP impact"
          value={`${summary.monthlyDelta >= 0 ? "+" : "−"}${formatMoney(Math.abs(summary.monthlyDelta))}`}
          note="At current daily velocity"
        />
        <StatCard label="Competitor coverage" value={`${summary.withCompetitor}/${rows.length}`} note={`${summary.cheapest} cheapest in market`} />
      </div>

      <SectionCard
        title="Repricing controls"
        description="Category rules set a target GP, a floor, a ceiling and a competitor strategy. Every move still needs approval."
        actions={
          <>
            <Button size="sm" disabled={selected.size === 0} onClick={() => submit(selected)}>
              <CheckCircle2 />
              Submit {selected.size || ""} for approval
            </Button>
            <Button variant="outline" size="sm" onClick={exportSheet} disabled={rows.length === 0}>
              <Download />
              Export price sheet
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex items-center gap-2">
            <Switch id="use-category-rules" checked={useCategoryRules} onCheckedChange={setUseCategoryRules} />
            <Label htmlFor="use-category-rules" className="text-sm">
              Use category rules
            </Label>
          </div>
          {!useCategoryRules ? (
            <>
              <Field label="Target GP %">
                <Input className="h-8 w-24" value={globalTarget} onChange={(event) => setGlobalTarget(event.target.value)} inputMode="decimal" />
              </Field>
              <Field label="GP floor %">
                <Input className="h-8 w-24" value={globalMin} onChange={(event) => setGlobalMin(event.target.value)} inputMode="decimal" />
              </Field>
              <Field label="Strategy">
                <Select value={globalStrategy} onValueChange={(value) => setGlobalStrategy(value as PricingStrategy)}>
                  <SelectTrigger className="h-8 w-52">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STRATEGIES.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </>
          ) : null}
          <Field label="Rounding">
            <Select value={rounding} onValueChange={(value) => setRounding(value as RoundingRule)}>
              <SelectTrigger className="h-8 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROUNDING.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Max move vs shelf %">
            <Input
              className="h-8 w-28"
              value={changeGuardrail}
              onChange={(event) => setChangeGuardrail(Number(event.target.value) || 0)}
              inputMode="numeric"
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search item or barcode" className="h-8 pl-8" />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-8 w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All categories</SelectItem>
              {categories.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {entry}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Switch id="kvi-only" checked={kviOnly} onCheckedChange={setKviOnly} />
            <Label htmlFor="kvi-only" className="text-xs">
              KVI only
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="competitor-only" checked={competitorOnly} onCheckedChange={setCompetitorOnly} />
            <Label htmlFor="competitor-only" className="text-xs">
              Competitor data only
            </Label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSelected(new Set(rows.filter((row) => row.belowFloor).map((row) => row.item.id)))}>
            Select below floor ({summary.belowFloor})
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSelected(new Set(rows.filter((row) => (row.delta ?? 0) > 0).map((row) => row.item.id)))}>
            Increases
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSelected(new Set(rows.filter((row) => (row.delta ?? 0) < 0).map((row) => row.item.id)))}>
            Decreases
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(rows.map((row) => row.item.id)))}>
            Select all {rows.length}
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">{selected.size} selected</span>
        </div>
      </SectionCard>

      <ScrollArea className="max-h-[620px] rounded-lg border border-border">
        <Table className="min-w-[1180px]">
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>Item</TableHead>
              <TableHead>Category / rule</TableHead>
              <TableHead className="text-right">Cost / WAC</TableHead>
              <TableHead className="text-right">Current</TableHead>
              <TableHead>Market</TableHead>
              <TableHead className="text-right">Recommended</TableHead>
              <TableHead className="text-right">GP / month</TableHead>
              <TableHead>Why</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paging.paged.map((row) => (
              <TableRow key={row.item.id}>
                <TableCell>
                  <Checkbox
                    aria-label={`Select ${row.item.name}`}
                    checked={selected.has(row.item.id)}
                    onCheckedChange={(checked) => {
                      setSelected((current) => {
                        const next = new Set(current);
                        if (checked) next.add(row.item.id);
                        else next.delete(row.item.id);
                        return next;
                      });
                    }}
                  />
                </TableCell>
                <TableCell className="max-w-[240px]">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {row.item.name}
                    {row.item.isKvi ? <Badge variant="secondary">KVI</Badge> : null}
                  </span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">{row.item.barcode}</span>
                </TableCell>
                <TableCell>
                  <span className="block text-xs">{row.item.category || "Uncategorised"}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {STRATEGY_LABEL[row.strategy]} · {row.rule.minGpPct}–{row.rule.maxGpPct}%
                  </span>
                </TableCell>
                <TableCell className="text-right text-sm tabular-nums">
                  {formatMoney(row.item.cost)}
                  <span className="block text-[11px] text-muted-foreground">WAC {formatMoney(row.item.wac)}</span>
                </TableCell>
                <TableCell className={`text-right text-sm tabular-nums ${row.belowFloor ? "text-destructive" : ""}`}>
                  {formatMoney(row.item.price)}
                  <span className="block text-[11px] text-muted-foreground">
                    GP {row.currentGp === null ? "—" : `${row.currentGp.toFixed(1)}%`}
                    {row.belowFloor ? " · below floor" : ""}
                  </span>
                </TableCell>
                <TableCell>
                  {row.competitor.min === null ? (
                    <span className="text-[11px] text-muted-foreground">No competitor price</span>
                  ) : (
                    <>
                      <span className="block text-xs tabular-nums">
                        {row.competitor.minCompetitor}: {formatMoney(row.competitor.min)}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {row.position} · index {row.competitor.priceIndex?.toFixed(0) ?? "—"}
                      </span>
                    </>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <span className="block text-sm font-semibold tabular-nums">{formatMoney(row.proposed)}</span>
                  <span className="text-[11px] text-muted-foreground">
                    GP {row.proposedGp === null ? "—" : `${row.proposedGp.toFixed(1)}%`}
                    {row.delta ? ` · ${row.delta > 0 ? "+" : "−"}${formatMoney(Math.abs(row.delta))}` : ""}
                  </span>
                </TableCell>
                <TableCell className={`text-right text-xs tabular-nums ${(row.monthlyDelta ?? 0) < 0 ? "text-destructive" : ""}`}>
                  {row.monthlyDelta === null ? "No velocity" : `${row.monthlyDelta >= 0 ? "+" : "−"}${formatMoney(Math.abs(row.monthlyDelta))}`}
                </TableCell>
                <TableCell className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
                  {row.explanation}
                  {row.guardrail !== "none" ? <Badge variant="outline" className="ml-1">{row.guardrail.replace("_", " ")}</Badge> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
      <Pager page={paging.page} pageCount={paging.pageCount} total={paging.total} onPage={paging.setPage} />

      <SectionCard
        title={`Category rules — ${coverage.total} categories`}
        description="New categories are seeded from their retail family. Edit a rule and the whole catalogue reprices live."
        actions={
          <>
            <Input value={ruleQuery} onChange={(event) => setRuleQuery(event.target.value)} placeholder="Filter categories" className="h-8 w-44" />
            <Button variant="outline" size="sm" onClick={() => setRules([])}>
              <RotateCcw />
              Reset rules
            </Button>
          </>
        }
      >
        <ScrollArea className="max-h-[360px] rounded-lg border border-border">
          <Table className="min-w-[980px]">
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Target %</TableHead>
                <TableHead className="text-right">Floor %</TableHead>
                <TableHead className="text-right">Ceiling %</TableHead>
                <TableHead>Strategy</TableHead>
                <TableHead className="text-right">Offset %</TableHead>
                <TableHead className="text-right">Max move %</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRules.map((rule) => (
                <TableRow key={rule.category}>
                  <TableCell className="text-xs font-medium">{rule.category}</TableCell>
                  <TableCell className="text-right">
                    <NumberCell ariaLabel={`${rule.category} target`} value={rule.targetGpPct} onChange={(value) => updateRule(rule.category, { targetGpPct: value ?? 0 })} />
                  </TableCell>
                  <TableCell className="text-right">
                    <NumberCell ariaLabel={`${rule.category} floor`} value={rule.minGpPct} onChange={(value) => updateRule(rule.category, { minGpPct: value ?? 0 })} />
                  </TableCell>
                  <TableCell className="text-right">
                    <NumberCell ariaLabel={`${rule.category} ceiling`} value={rule.maxGpPct} onChange={(value) => updateRule(rule.category, { maxGpPct: value ?? 0 })} />
                  </TableCell>
                  <TableCell>
                    <Select value={rule.strategy ?? DEFAULT_STRATEGY} onValueChange={(value) => updateRule(rule.category, { strategy: value as PricingStrategy })}>
                      <SelectTrigger className="h-8 w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STRATEGIES.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right">
                    <NumberCell ariaLabel={`${rule.category} offset`} value={rule.undercutPct ?? DEFAULT_UNDERCUT_PCT} onChange={(value) => updateRule(rule.category, { undercutPct: value ?? 0 })} />
                  </TableCell>
                  <TableCell className="text-right">
                    <NumberCell ariaLabel={`${rule.category} max move`} value={rule.maxChangePct ?? DEFAULT_MAX_CHANGE_PCT} onChange={(value) => updateRule(rule.category, { maxChangePct: value ?? 0 })} />
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${rule.category} rule`}
                      onClick={() => setRules(store.rules.filter((entry) => entry.category !== rule.category))}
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
        <p className="text-xs text-muted-foreground">
          {coverage.covered}/{coverage.total} categories covered · rules saved on this computer{store.importedAt ? ` · data from ${formatDateTime(store.importedAt)}` : ""}
        </p>
      </SectionCard>

      {rows.length === 0 ? (
        <Notice tone="info">No item has a valid cost yet. Fix missing costs in the Item Fixer.</Notice>
      ) : null}
    </div>
  );
}
