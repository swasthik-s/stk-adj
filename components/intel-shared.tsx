"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Database, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";

import { Notice, SectionCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorMessage, formatCurrency, formatNumber, getJson, sendJson } from "@/lib/api";
import type { Branch, Cell, IntelStatus, Row } from "@/lib/intel";

/** One GET per URL change. Nothing is invented when the request fails. */
export function useIntel<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(Boolean(url));
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (!url) return;
    const stamp = ++latest.current;
    setBusy(true);
    try {
      const result = await getJson<T>(url);
      if (stamp === latest.current) {
        setData(result);
        setError(null);
      }
    } catch (failure) {
      if (stamp === latest.current) setError(errorMessage(failure, "The request failed."));
    } finally {
      if (stamp === latest.current) setBusy(false);
    }
  }, [url]);

  useEffect(() => {
    // Start after the first paint, so the effect does not set state while it runs.
    const timer = setTimeout(() => void reload(), 0);
    return () => clearTimeout(timer);
  }, [reload]);

  return { data, error, busy, reload };
}

export function useIntelStatus() {
  const [status, setStatus] = useState<IntelStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [migrating, setMigrating] = useState(false);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      setStatus(await getJson<IntelStatus>("/api/intel/status"));
      setError(null);
    } catch (failure) {
      setError(errorMessage(failure, "The local service did not answer."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void reload(), 0);
    return () => clearTimeout(timer);
  }, [reload]);

  const migrate = useCallback(async () => {
    setMigrating(true);
    try {
      const result = await sendJson<{ ok: boolean; detail: string }>("/api/intel/migrate", {});
      toast.success(result.detail || "The Stox tables are ready.");
      await reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The migration failed."));
    } finally {
      setMigrating(false);
    }
  }, [reload]);

  return { status, error, busy, migrating, reload, migrate };
}

/**
 * The red warning that sits above a screen when its source table is empty.
 * It names the table and the field the ingestion agent must fill.
 */
export function SourceWarning({
  title,
  detail,
  onMigrate,
  migrating,
}: {
  title: string;
  detail: string;
  onMigrate?: () => void;
  migrating?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Notice tone="error" title={title}>
        {detail}
      </Notice>
      {onMigrate ? (
        <Button variant="outline" size="sm" onClick={onMigrate} disabled={migrating}>
          {migrating ? <Loader2 className="animate-spin" /> : <Database />}
          Apply Stox migration
        </Button>
      ) : null}
    </div>
  );
}

/** Gate for a screen: explains the missing table, then renders the content. */
export function SourceGate({
  status,
  error,
  needs,
  onMigrate,
  migrating,
  children,
}: {
  status: IntelStatus | null;
  error: string | null;
  needs: string[];
  onMigrate?: () => void;
  migrating?: boolean;
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <Notice tone="error" title="The service did not answer">
        {error}
      </Notice>
    );
  }
  if (!status) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Checking the Supabase tables…
      </div>
    );
  }
  const missing = needs.filter((table) => !status.tables?.[table]);
  if (missing.length > 0) {
    return (
      <SourceWarning
        title="The Stox tables are missing"
        detail={`Supabase has no ${missing.join(", ")}. Apply the Stox migration to create them. No existing table is changed.`}
        onMigrate={onMigrate}
        migrating={migrating}
      />
    );
  }
  return (
    <div className="space-y-4">
      {status.detail ? (
        <Notice tone="warning" title="No source rows yet">
          {status.detail}
        </Notice>
      ) : null}
      {children}
    </div>
  );
}

export type Column = {
  key: string;
  label: string;
  render?: (row: Row) => React.ReactNode;
  numeric?: boolean;
  className?: string;
};

export function cell(value: Cell): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

export function DataTable({
  columns,
  rows,
  empty,
  dense = true,
}: {
  columns: Column[];
  rows: Row[];
  empty: string;
  dense?: boolean;
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-10 text-center text-sm text-muted-foreground">
        {empty}
      </div>
    );
  }
  return (
    <ScrollArea className="w-full rounded-lg border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={column.numeric ? "text-right" : undefined}
              >
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={String(row.id ?? row.item_key ?? row.code ?? index)}>
              {columns.map((column) => (
                <TableCell
                  key={column.key}
                  className={
                    column.numeric
                      ? `text-right tabular-nums ${column.className ?? ""}`
                      : column.className
                  }
                  style={dense ? { paddingTop: 6, paddingBottom: 6 } : undefined}
                >
                  {column.render ? column.render(row) : cell(row[column.key])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

export function Pager({
  page,
  size,
  total,
  onPage,
  busy,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  busy?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, size)));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {total.toLocaleString()} row{total === 1 ? "" : "s"} · page {page} of {pages}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(page - 1)}
          disabled={busy || page <= 1}
        >
          <ChevronLeft />
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(page + 1)}
          disabled={busy || page >= pages}
        >
          Next
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSubmit?: () => void;
}) {
  return (
    <form
      className="relative w-full sm:w-72"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-8 pl-8 text-xs"
      />
    </form>
  );
}

export function BranchSelect({
  branches,
  value,
  onChange,
}: {
  branches: Branch[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label="Branch"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
    >
      <option value="">All branches</option>
      {branches.map((branch) => (
        <option key={branch.code} value={branch.code}>
          {branch.code}
          {branch.name ? ` · ${branch.name}` : ""}
        </option>
      ))}
    </select>
  );
}

export function StatusBadge({ value }: { value: string }) {
  const tone =
    value === "matched" || value === "Low"
      ? "border-success/40 bg-success/10 text-success"
      : value === "variance" || value === "High"
        ? "border-destructive/40 bg-destructive/10 text-destructive"
        : value === "incomplete" || value === "Medium"
          ? "border-warning/40 bg-warning/10 text-warning"
          : "border-border bg-muted/40 text-muted-foreground";
  return (
    <Badge variant="outline" className={`font-medium ${tone}`}>
      {value}
    </Badge>
  );
}

export function SeverityBadge({ value }: { value: string }) {
  return <StatusBadge value={value} />;
}

export function Counts({ value, money }: { value: number | null | undefined; money?: boolean }) {
  if (value === null || value === undefined) return <>—</>;
  return <>{money ? formatCurrency(value) : formatNumber(value)}</>;
}

export function Unavailable({ error }: { error: string }) {
  return (
    <SectionCard title="Data unavailable" description="This screen only shows rows from Supabase.">
      <Notice tone="error">{error}</Notice>
      <p className="text-xs text-muted-foreground">
        Check the Database screen: the connection string must point at the Supabase project, and the
        local service must be running.
      </p>
    </SectionCard>
  );
}

export { RefreshCw };
