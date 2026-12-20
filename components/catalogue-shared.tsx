"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useCatalogueLoading } from "@/lib/catalogue/store";
import type { ApprovalStatus, RiskSeverity } from "@/lib/catalogue/types";

export type ParsedTable = {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
  truncated: boolean;
  sheet: string;
  headerRow: number;
};

/** Lets any screen jump to another module without prop drilling. */
export function openModule(id: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("stk:open-module", { detail: id }));
}

let manualEntryPending = false;

/** Opens the item master and asks it to show the manual entry form. */
export function openManualEntry() {
  if (typeof window === "undefined") return;
  manualEntryPending = true;
  openModule("catalogue");
  window.dispatchEvent(new CustomEvent("stk:manual-entry"));
}

/** The item master calls this when it mounts or when it gets the event. */
export function consumeManualEntry(): boolean {
  if (!manualEntryPending) return false;
  manualEntryPending = false;
  return true;
}

/** Shown while the item list is still loading from the database. */
export function LoadingItems({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 border border-border bg-muted/40 text-muted-foreground",
        compact ? "rounded-md px-3 py-2 text-xs" : "rounded-lg px-4 py-3 text-sm",
      )}
    >
      <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
      Loading items…
    </div>
  );
}

/** Red warning: the workspace has no items, so no value on screen is real. */
export function NoDataNotice({ compact = false }: { compact?: boolean }) {
  const loading = useCatalogueLoading();
  if (loading) return <LoadingItems compact={compact} />;
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 border border-destructive/40 bg-destructive/5",
        compact ? "rounded-md px-3 py-2" : "rounded-lg px-4 py-3",
      )}
    >
      <TriangleAlert className={cn("shrink-0 text-destructive", compact ? "size-3.5" : "size-4")} />
      <p className={cn("min-w-0 flex-1 text-destructive", compact ? "text-xs" : "text-sm")}>
        <span className="font-semibold">No data.</span> The app shows no values until you enter items by hand.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-7 gap-1 px-2 text-xs" onClick={openManualEntry}>
          <Plus className="size-3.5" />
          Enter item by hand
        </Button>
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => openModule("catalogue")}>
          Open item master
        </Button>
      </div>
    </div>
  );
}

/** Normal empty state for a screen that reads the item master. */
export function NoDataEmpty({ what = "items" }: { what?: string }) {
  const loading = useCatalogueLoading();
  if (loading) return <LoadingItems />;
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-8 text-center">
      <p className="text-sm font-medium">No data yet</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
        This screen shows no values until {what} exist in the item master. The app does not use sample values.
      </p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={openManualEntry}>
          <Plus />
          Enter item by hand
        </Button>
        <Button variant="outline" size="sm" onClick={() => openModule("catalogue")}>
          Open item master
        </Button>
      </div>
    </div>
  );
}

export function usePaged<T>(rows: T[], size = 25) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pageCount);
  return {
    page: current,
    pageCount,
    total: rows.length,
    size,
    paged: rows.slice((current - 1) * size, current * size),
    setPage,
  };
}

export function Pager({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
      <span className="tabular-nums">
        Page {page} of {pageCount} · {total.toLocaleString()} rows
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Next page"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

export function NumberCell({
  value,
  onChange,
  ariaLabel,
  className,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      aria-label={ariaLabel}
      inputMode="decimal"
      value={text ?? (value === null || value === undefined ? "" : String(value))}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const parsed = next.trim() === "" ? null : Number(next.replace(",", "."));
        if (parsed === null || Number.isFinite(parsed)) onChange(parsed);
      }}
      onBlur={() => setText(null)}
      className={cn("h-8 w-24 border-transparent bg-transparent text-right tabular-nums shadow-none hover:border-border", className)}
    />
  );
}

export function TextCell({
  value,
  onChange,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      aria-label={ariaLabel}
      value={text ?? value}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== null && text !== value) onChange(text);
        setText(null);
      }}
      className={cn("h-8 border-transparent bg-transparent shadow-none hover:border-border", className)}
    />
  );
}

export function SeverityBadge({ severity }: { severity: RiskSeverity }) {
  const variant = severity === "Critical" ? "destructive" : severity === "High" ? "outline" : "secondary";
  return <Badge variant={variant}>{severity}</Badge>;
}

export function StatusBadge({ status }: { status: ApprovalStatus }) {
  return (
    <Badge variant={status === "Approved" ? "default" : status === "Rejected" ? "destructive" : "secondary"}>
      {status}
    </Badge>
  );
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function percent(value: number | null, digits = 1): string {
  return value === null ? "—" : `${value.toFixed(digits)}%`;
}
