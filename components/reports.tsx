"use client";

import { useMemo } from "react";
import { Download } from "lucide-react";

import { openModule } from "@/components/catalogue-shared";
import { EmptyState, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { analyzeCatalogue } from "@/lib/catalogue/analytics";
import { formatMoney } from "@/lib/catalogue/retail-math";
import { useCatalogueStore } from "@/lib/catalogue/store";

export default function ReportsWorkspace() {
  const store = useCatalogueStore();
  const analytics = useMemo(
    () =>
      analyzeCatalogue(store.items, {
        lowCoverDays: store.settings.lowCoverDays,
        expiryWarningDays: store.settings.expiryWarningDays,
        requireImage: store.settings.requireImage,
      }),
    [store.items, store.settings],
  );

  const pending = store.approvals.filter((entry) => entry.status === "Pending").length;
  const approved = store.approvals.filter((entry) => entry.status === "Approved").length;
  const rejected = store.approvals.filter((entry) => entry.status === "Rejected").length;

  if (store.items.length === 0) {
    return (
      <SectionCard title="Reports" description="Catalogue valuation, margin and risk reporting.">
        <EmptyState>
          No data to report yet. Import the masterlist first.
          <span className="mt-2 block">
            <Button size="sm" onClick={() => openModule("catalogue")}>
              Open Catalogue
            </Button>
          </span>
        </EmptyState>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Canonical items" value={analytics.skus.toLocaleString()} note={`${analytics.categoryCount} categories`} />
        <StatCard label="Inventory value" value={formatMoney(analytics.inventoryValue)} note={`Retail ${formatMoney(analytics.retailValue)}`} />
        <StatCard label="Average GP" value={analytics.avgGp === null ? "—" : `${analytics.avgGp.toFixed(1)}%`} note={`Weighted ${analytics.weightedGp?.toFixed(1) ?? "—"}% · ${analytics.noGp} without GP`} />
        <StatCard label="Risk exposure" value={formatMoney(analytics.deadStockValue)} note={`${analytics.attention} items need attention`} />
      </div>

      <SectionCard
        title="Category valuation and margin"
        description="Where the stock value sits, and how each category earns."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadCsv(
                "stk-adj-category-report.csv",
                ["Category", "SKUs", "Stock Value", "Share %", "Average GP %", "Attention"],
                analytics.categories.map((slice) => [slice.category, slice.skus, slice.value.toFixed(2), slice.sharePct.toFixed(1), slice.avgGp?.toFixed(1) ?? "", slice.attention]),
              )
            }
          >
            <Download />
            Export
          </Button>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="text-right">SKUs</TableHead>
              <TableHead className="text-right">Stock value</TableHead>
              <TableHead className="text-right">Share</TableHead>
              <TableHead className="text-right">Avg GP</TableHead>
              <TableHead className="text-right">Attention</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {analytics.categories.map((slice) => (
              <TableRow key={slice.category}>
                <TableCell className="text-xs font-medium">{slice.category}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{slice.skus}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{formatMoney(slice.value)}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{slice.sharePct.toFixed(1)}%</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{slice.avgGp === null ? "—" : `${slice.avgGp.toFixed(1)}%`}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{slice.attention}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">
          Top 10 items hold {analytics.concentrationTopPct.toFixed(1)}% of the stock value · image coverage {analytics.imageCoverage}%
        </p>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Margin bands" description="Item count in each GP band.">
          <div className="space-y-2">
            {analytics.marginBands.map((band) => (
              <div key={band.label} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-xs">
                <span>{band.label}</span>
                <span className="tabular-nums">{band.count.toLocaleString()}</span>
                <Badge variant={band.tone === "danger" ? "destructive" : band.tone === "warning" ? "outline" : "secondary"}>{band.tone}</Badge>
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title="Risk distribution"
          description="Stock, cover, expiry and velocity signals."
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv(
                  "stk-adj-risk-signals.csv",
                  ["Signal", "Count", "Meaning"],
                  analytics.risk.map((signal) => [signal.label, signal.count, signal.hint]),
                )
              }
            >
              <Download />
              Export
            </Button>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Signal</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead>Meaning</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {analytics.risk.map((signal) => (
                <TableRow key={signal.key}>
                  <TableCell className="text-xs">{signal.label}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{signal.count.toLocaleString()}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{signal.hint}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Top inventory value"
          description="Highest stock value at cost."
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv(
                  "stk-adj-top-value.csv",
                  ["Item", "Stock Value", "Share %", "Cover Days"],
                  analytics.topValue.map((entry) => [entry.name, entry.value.toFixed(2), entry.sharePct.toFixed(1), entry.coverDays?.toFixed(1) ?? ""]),
                )
              }
            >
              <Download />
              Export
            </Button>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="text-right">Share</TableHead>
                <TableHead className="text-right">Cover</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {analytics.topValue.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="max-w-[220px] truncate text-xs">{entry.name}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{formatMoney(entry.value)}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{entry.sharePct.toFixed(1)}%</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{entry.coverDays === null ? "—" : `${entry.coverDays.toFixed(0)}d`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>

        <SectionCard title="Governance" description="Approval and audit posture.">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Pending" value={pending} />
            <StatCard label="Approved" value={approved} />
            <StatCard label="Rejected" value={rejected} />
          </div>
          <p className="text-xs text-muted-foreground">
            {store.audit.length} audit events · data source {store.sourceName || "manual"} · role {store.role}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => openModule("approvals")}>
              Approval queue
            </Button>
            <Button size="sm" variant="outline" onClick={() => openModule("governance")}>
              Administration
            </Button>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
