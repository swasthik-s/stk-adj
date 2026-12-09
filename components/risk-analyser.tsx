"use client";

import { useMemo, useState } from "react";
import { Download, Search } from "lucide-react";

import { Pager, SeverityBadge, openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { analyzeRisks, formatMoney } from "@/lib/catalogue/retail-math";
import { useCatalogueStore } from "@/lib/catalogue/store";

const CATEGORIES = ["All", "Pricing", "Inventory", "Expiry & Wastage", "Purchasing", "Sales"] as const;

export default function RiskAnalyserWorkspace() {
  const store = useCatalogueStore();
  const [severity, setSeverity] = useState("All");
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");

  const risks = useMemo(
    () => analyzeRisks(store.items, store.settings.lowMarginPct, store.settings.expiryWarningDays),
    [store.items, store.settings.lowMarginPct, store.settings.expiryWarningDays],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return risks.filter((risk) => {
      if (severity !== "All" && risk.severity !== severity) return false;
      if (category !== "All" && risk.category !== category) return false;
      if (!needle) return true;
      return risk.item.name.toLowerCase().includes(needle) || risk.item.barcode.toLowerCase().includes(needle) || risk.type.toLowerCase().includes(needle);
    });
  }, [risks, severity, category, query]);

  const paging = usePaged(filtered, 30);

  const impact = risks.reduce((sum, risk) => sum + (risk.financialImpact ?? 0), 0);
  const critical = risks.filter((risk) => risk.severity === "Critical").length;
  const high = risks.filter((risk) => risk.severity === "High").length;
  const affected = new Set(risks.map((risk) => risk.item.id)).size;

  function exportRisks() {
    downloadCsv(
      "stk-adj-risk-register.csv",
      ["Severity", "Category", "Type", "Item Number", "Barcode", "Item Name", "Evidence", "Financial Impact", "Suggested Action"],
      filtered.map((risk) => [
        risk.severity,
        risk.category,
        risk.type,
        risk.item.itemNumber,
        risk.item.barcode,
        risk.item.name,
        risk.evidence,
        risk.financialImpact?.toFixed(2) ?? "",
        risk.suggestedAction,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open findings" value={risks.length.toLocaleString()} note={`${affected} items affected`} />
        <StatCard label="Critical" value={critical.toLocaleString()} note="Fix before the next price run" />
        <StatCard label="High" value={high.toLocaleString()} note="Review this week" />
        <StatCard label="Financial exposure" value={formatMoney(impact)} note="Cost of the exposed stock or margin" />
      </div>

      <SectionCard
        title="Risk register"
        description="Pricing, inventory, expiry, purchasing and sales risks. Every finding carries evidence, money at stake and a corrective action."
        actions={
          <Button variant="outline" size="sm" onClick={exportRisks} disabled={filtered.length === 0}>
            <Download />
            Export CSV
          </Button>
        }
      >
        {store.items.length === 0 ? (
          <EmptyState>
            Import the masterlist first. The analyser needs cost, price, stock, sales and expiry data.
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
                <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search item, barcode or finding" className="h-8 pl-8" />
              </div>
              <Select value={severity} onValueChange={setSeverity}>
                <SelectTrigger className="h-8 w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["All", "Critical", "High", "Medium"].map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {entry === "All" ? "All severities" : entry}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-8 w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {entry === "All" ? "All categories" : entry}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {filtered.length === 0 ? (
              <EmptyState>No finding matches this filter. That is a good result.</EmptyState>
            ) : (
              <ScrollArea className="rounded-lg border border-border">
                <Table className="min-w-[1040px]">
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <TableHead>Severity</TableHead>
                      <TableHead>Finding</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead>Evidence</TableHead>
                      <TableHead className="text-right">Impact</TableHead>
                      <TableHead>Suggested action</TableHead>
                      <TableHead className="w-28" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paging.paged.map((risk) => (
                      <TableRow key={risk.id}>
                        <TableCell>
                          <SeverityBadge severity={risk.severity} />
                        </TableCell>
                        <TableCell>
                          <span className="block text-xs font-medium">{risk.type}</span>
                          <Badge variant="secondary" className="mt-1">
                            {risk.category}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[180px]">
                          <span className="block truncate text-xs">{risk.item.name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">{risk.item.barcode}</span>
                        </TableCell>
                        <TableCell className="max-w-[280px] text-xs text-muted-foreground">{risk.evidence}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatMoney(risk.financialImpact)}</TableCell>
                        <TableCell className="max-w-[240px] text-xs text-muted-foreground">{risk.suggestedAction}</TableCell>
                        <TableCell>
                          <Button variant="outline" size="xs" onClick={() => openModule(risk.category === "Pricing" ? "repricer" : "fixer")}>
                            Resolve
                          </Button>
                        </TableCell>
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
