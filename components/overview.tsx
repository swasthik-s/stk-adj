"use client";

import { useMemo } from "react";
import {
  Activity,
  ArrowRight,
  BadgePercent,
  Boxes,
  CircleAlert,
  ClipboardCheck,
  FileText,
  Gauge,
  PackageSearch,
  Printer,
  ShieldAlert,
  Sparkles,
  Stamp,
  Tag,
  TriangleAlert,
  Wrench,
} from "lucide-react";

import { NoDataNotice, openManualEntry, openModule } from "@/components/catalogue-shared";
import { Stagger, StaggerItem } from "@/components/motion";
import { EmptyState, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MODULES } from "@/lib/app-modules";
import type { ModuleId } from "@/lib/app-modules";
import { analyzeCatalogue } from "@/lib/catalogue/analytics";
import { analyzeRisks, formatMoney } from "@/lib/catalogue/retail-math";
import { useCatalogueStore } from "@/lib/catalogue/store";
import { cn } from "@/lib/utils";

export type HealthState = "checking" | "online" | "offline";

const TONE: Record<string, string> = {
  danger: "bg-destructive",
  warning: "bg-warning",
  default: "bg-primary/60",
  success: "bg-success",
};

function pct(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}%`;
}

function days(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : `${value.toFixed(0)} d`;
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const dayCount = Math.round(hours / 24);
  if (dayCount < 30) return `${dayCount} d ago`;
  return new Date(iso).toLocaleDateString();
}

function dateLabel(iso: string | null): string {
  if (!iso) return "No data";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "No data" : parsed.toLocaleString();
}

function Meter({ value, tone = "default" }: { value: number; tone?: string }) {
  const width = Math.min(100, Math.max(0, value));
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span className={cn("block h-full rounded-full", TONE[tone] ?? TONE.default)} style={{ width: `${width}%` }} />
    </span>
  );
}

const QUICK_ACTIONS: { id: ModuleId; label: string; icon: typeof PackageSearch }[] = [
  { id: "catalogue", label: "Item master", icon: PackageSearch },
  { id: "negative", label: "Negative stock", icon: Boxes },
  { id: "fixer", label: "Item fixer", icon: Wrench },
  { id: "repricer", label: "Repricer", icon: BadgePercent },
  { id: "orders", label: "Order creator", icon: ClipboardCheck },
  { id: "reports", label: "Reports", icon: FileText },
  { id: "sheet", label: "Labels", icon: Tag },
  { id: "batch", label: "Batch print", icon: Printer },
];

const TOOL_GROUPS: { name: string; ids: ModuleId[] }[] = [
  { name: "Documents", ids: ["catalogue", "pdf", "image"] },
  { name: "Inventory", ids: ["negative", "audit", "fixer", "images", "templates", "layouts"] },
  { name: "Intelligence", ids: ["assistant", "repricer", "risk", "orders", "promotions", "reports"] },
  { name: "Printing", ids: ["labels", "batch", "sheet"] },
  { name: "System", ids: ["approvals", "governance", "archive", "database", "settings"] },
];

export default function OverviewWorkspace({ health }: { health: HealthState }) {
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

  const risks = useMemo(
    () => analyzeRisks(store.items, store.settings.lowMarginPct, store.settings.expiryWarningDays),
    [store.items, store.settings],
  );

  const pending = store.approvals.filter((entry) => entry.status === "Pending");
  const approved = store.approvals.filter((entry) => entry.status === "Approved").length;
  const rejected = store.approvals.filter((entry) => entry.status === "Rejected").length;
  const riskMax = Math.max(1, ...analytics.risk.map((signal) => signal.count));
  const categoryMax = Math.max(1, ...analytics.categories.map((slice) => slice.value));
  const coverTarget = store.settings.leadTimeDays + store.settings.safetyDays + store.settings.coverDays;
  const riskExposure = risks.reduce((sum, risk) => sum + (risk.financialImpact ?? 0), 0);

  const tools = (
    <SectionCard
      title="Workspace tools"
      description="Every module, grouped the same way as the menu bar. Press Ctrl+K to search."
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {TOOL_GROUPS.map((group) => (
          <div key={group.name} className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group.name}</p>
            <div className="flex flex-col gap-0.5">
              {group.ids.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => openModule(id)}
                  className="group flex items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <span className="size-1 rounded-full bg-border group-hover:bg-foreground/40" />
                  <span className="truncate">{MODULES[id].label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );

  if (store.items.length === 0) {
    return (
      <div className="space-y-4">
        <NoDataNotice />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Catalogue items" value="—" note="No items entered yet" icon={Boxes} />
          <StatCard
            label="Local service"
            value={health === "online" ? "Ready" : health === "offline" ? "Offline" : "Checking"}
            note="File and print service on this PC"
            icon={Activity}
          />
          <StatCard label="Open approvals" value="0" note={`Role ${store.role}`} icon={Stamp} />
          <StatCard label="Data source" value="None" note={store.sourceName || "No data file loaded"} icon={FileText} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard
            title="How data gets in"
            description="The app never fills a value for you. You add every item."
            className="lg:col-span-2"
          >
            <ol className="space-y-2">
              {[
                { text: "Enter one item by hand: name, barcode, cost, price and stock.", id: "manual", action: "Enter item" },
                { text: "Have a file? Import your own CSV or Excel in the item master. Nothing is loaded by default.", id: "catalogue", action: "Open item master" },
                { text: "Check the values, then use the fixer, repricer and reports on that data.", id: "fixer", action: "Open item fixer" },
              ].map((step, index) => (
                <li key={step.text} className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full border border-border bg-secondary text-[11px] font-semibold">
                    {index + 1}
                  </span>
                  <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">{step.text}</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs font-normal"
                    onClick={() => (step.id === "manual" ? openManualEntry() : openModule(step.id))}
                  >
                    {step.action}
                    <ArrowRight />
                  </Button>
                </li>
              ))}
            </ol>
          </SectionCard>

          <SectionCard title="System status" description="What this PC can do right now.">
            <div className="space-y-2 text-xs">
              <StatusRow label="Local service" value={health === "online" ? "Ready" : health === "offline" ? "Offline" : "Checking"} tone={health === "online" ? "success" : health === "offline" ? "danger" : "warning"} />
              <StatusRow label="Data source" value={store.sourceName || "No data"} tone="danger" />
              <StatusRow label="Role" value={store.role} />
              <StatusRow label="Audit events" value={store.audit.length.toLocaleString()} />
              <StatusRow label="Last data change" value={dateLabel(store.importedAt)} tone={store.importedAt ? undefined : "danger"} />
            </div>
          </SectionCard>
        </div>

        {tools}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <StaggerItem>
          <StatCard
            label="Catalogue items"
            value={analytics.skus.toLocaleString()}
            note={`${analytics.categoryCount} categories · ${store.sourceName || "manual"}`}
            icon={Boxes}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Stock at cost"
            value={formatMoney(analytics.inventoryValue)}
            note={`Retail ${formatMoney(analytics.retailValue)}`}
            icon={BadgePercent}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Margin"
            value={pct(analytics.avgGp)}
            note={`Weighted ${pct(analytics.weightedGp)} · ${analytics.noGp} without GP`}
            icon={Gauge}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Stock cover"
            value={days(analytics.avgCoverDays)}
            note={`${analytics.dailyUnits.toFixed(1)} units per day · target ${coverTarget} d`}
            icon={Activity}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Needs attention"
            value={analytics.attention.toLocaleString()}
            note={`${analytics.missingCost} no cost · ${analytics.missingImage} no image`}
            icon={TriangleAlert}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Open approvals"
            value={pending.length.toLocaleString()}
            note={`${approved} approved · ${rejected} rejected`}
            icon={Stamp}
          />
        </StaggerItem>
      </Stagger>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Inventory health"
          description="How many items carry each stock, pricing and data signal."
          className="xl:col-span-2"
          actions={
            <Button variant="outline" size="sm" onClick={() => openModule("risk")}>
              <ShieldAlert />
              Risk analyser
            </Button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {analytics.risk.map((signal) => (
              <button
                key={signal.key}
                type="button"
                onClick={() => openModule(signal.key === "expiry" ? "promotions" : "risk")}
                className="rounded-lg border border-border px-3 py-2 text-left transition-colors hover:border-foreground/25 hover:bg-muted/40"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium">{signal.label}</span>
                  <span className="text-sm font-semibold tabular-nums">{signal.count.toLocaleString()}</span>
                </div>
                <Meter value={(signal.count / riskMax) * 100} tone={signal.tone} />
                <p className="mt-1 truncate text-[11px] text-muted-foreground">{signal.hint}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span>
              Dead stock value <strong className="font-medium text-foreground">{formatMoney(analytics.deadStockValue)}</strong>
            </span>
            <span>
              Money at stake <strong className="font-medium text-foreground">{formatMoney(riskExposure)}</strong>
            </span>
            <span>
              Image coverage <strong className="font-medium text-foreground">{analytics.imageCoverage}%</strong>
            </span>
            <span>
              Top 10 items hold <strong className="font-medium text-foreground">{pct(analytics.concentrationTopPct)}</strong> of value
            </span>
          </div>
        </SectionCard>

        <SectionCard
          title="Approval queue"
          description="Requests that wait for a decision."
          actions={
            <Button variant="ghost" size="sm" onClick={() => openModule("approvals")}>
              All
              <ArrowRight />
            </Button>
          }
        >
          {pending.length === 0 ? (
            <EmptyState>No approvals are waiting.</EmptyState>
          ) : (
            <div className="divide-y divide-border">
              {pending.slice(0, 6).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => openModule("approvals")}
                  className="flex w-full items-start justify-between gap-3 py-2 text-left transition-colors hover:text-foreground"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{entry.itemName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {entry.actionType} · {entry.requestedBy}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <Badge variant="outline" className="font-normal">
                      Pending
                    </Badge>
                    <p className="mt-1 text-[11px] text-muted-foreground">{timeAgo(entry.timestamp)}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard title="Category value" description="Stock value at cost, highest first.">
          {analytics.categories.length === 0 ? (
            <EmptyState>No stock value yet. Check unit costs in the item master.</EmptyState>
          ) : (
            <div className="space-y-2.5">
              {analytics.categories.slice(0, 7).map((slice) => (
                <div key={slice.category} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-medium">{slice.category}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatMoney(slice.value)} · {pct(slice.sharePct)}
                    </span>
                  </div>
                  <Meter value={(slice.value / categoryMax) * 100} tone={slice.attention > 0 ? "warning" : "success"} />
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Margin bands"
          description="Items in each gross-profit band."
          actions={
            <Button variant="ghost" size="sm" onClick={() => openModule("repricer")}>
              Reprice
              <ArrowRight />
            </Button>
          }
        >
          <div className="space-y-2">
            {analytics.marginBands.map((band) => (
              <div key={band.label} className="flex items-center gap-3">
                <span className="w-16 shrink-0 text-xs text-muted-foreground">{band.label}</span>
                <span className="flex-1">
                  <Meter value={analytics.skus > 0 ? (band.count / analytics.skus) * 100 : 0} tone={band.tone} />
                </span>
                <span className="w-10 shrink-0 text-right text-xs tabular-nums">{band.count}</span>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Below-cost stock needs a price or cost fix in the Repricer and Item fixer.
          </p>
        </SectionCard>

        <SectionCard
          title="Working capital"
          description="Where the stock money sits."
        >
          <div className="space-y-2">
            <StatusRow label="Stock at cost" value={formatMoney(analytics.inventoryValue)} />
            <StatusRow label="Retail value" value={formatMoney(analytics.retailValue)} />
            <StatusRow label="Potential GP" value={formatMoney(analytics.potentialGpValue)} />
            <StatusRow label="Dead stock" value={formatMoney(analytics.deadStockValue)} tone={analytics.deadStockValue > 0 ? "warning" : undefined} />
            <StatusRow label="Units on hand" value={analytics.stockUnits.toLocaleString()} />
            <StatusRow label="Overstock items" value={`${analytics.overstock} · 90 d +`} />
            <StatusRow
              label="Cover vs target"
              value={`${days(analytics.avgCoverDays)} / ${coverTarget} d`}
              tone={analytics.avgCoverDays !== null && analytics.avgCoverDays < coverTarget ? "warning" : "success"}
            />
          </div>
        </SectionCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionCard
          title="Priority actions"
          description="The risks with the largest money impact first."
          className="xl:col-span-2"
          actions={
            <Button variant="outline" size="sm" onClick={() => openModule("risk")}>
              <ShieldAlert />
              Full risk list
            </Button>
          }
        >
          {risks.length === 0 ? (
            <EmptyState>No risk found in the current masterlist.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Risk</TableHead>
                  <TableHead className="text-right">Impact</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {risks.slice(0, 6).map((risk) => (
                  <TableRow key={risk.id}>
                    <TableCell className="max-w-[200px] truncate text-xs font-medium">{risk.item.name}</TableCell>
                    <TableCell className="text-xs">
                      <span className="flex items-center gap-2">
                        <CircleAlert
                          className={cn(
                            "size-3.5 shrink-0",
                            risk.severity === "Critical"
                              ? "text-destructive"
                              : risk.severity === "High"
                                ? "text-warning"
                                : "text-muted-foreground",
                          )}
                        />
                        <span className="truncate">{risk.type}</span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {risk.financialImpact === null ? "—" : formatMoney(risk.financialImpact)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs font-normal"
                        onClick={() => openModule(risk.category === "Pricing" ? "repricer" : risk.category === "Purchasing" ? "orders" : "fixer")}
                      >
                        Fix
                        <ArrowRight />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <SectionCard
          title="Recent activity"
          description="The last audited actions."
          actions={
            <Button variant="ghost" size="sm" onClick={() => openModule("archive")}>
              History
              <ArrowRight />
            </Button>
          }
        >
          {store.audit.length === 0 ? (
            <EmptyState>No activity recorded yet.</EmptyState>
          ) : (
            <ol className="space-y-2">
              {store.audit.slice(0, 7).map((entry) => (
                <li key={entry.id} className="flex gap-2 text-xs">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary/60" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{entry.action}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {entry.module} · {entry.itemName} · {timeAgo(entry.timestamp)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>

      <Card className="gap-0 py-2 shadow-none">
        <CardContent className="flex flex-wrap items-center gap-1 px-2">
          <span className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Quick actions</span>
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <Button
                key={action.id}
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
                onClick={() => openModule(action.id)}
              >
                <Icon className="size-3.5" />
                {action.label}
              </Button>
            );
          })}
          <span className="ml-auto hidden items-center gap-1 px-1 text-[11px] text-muted-foreground sm:flex">
            <Sparkles className="size-3" />
            {store.role} · {store.audit.length.toLocaleString()} audit events
          </span>
        </CardContent>
      </Card>

      {tools}
    </div>
  );
}

function StatusRow({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5 text-xs last:border-0 last:pb-0">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={cn(
          "min-w-0 truncate text-right font-medium tabular-nums",
          tone === "danger" && "text-destructive",
          tone === "warning" && "text-warning",
          tone === "success" && "text-success",
        )}
      >
        {value}
      </span>
    </div>
  );
}

