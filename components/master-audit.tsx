"use client";

import { useMemo, useState } from "react";
import { Download, RefreshCw, ScanSearch } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, EmptyState, Field, FileDrop, Notice, SectionCard, StatCard, StatSkeleton } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadBlob, errorMessage, formatNumber, saveBlob, sendJson } from "@/lib/api";
import { uploadPrivateFile } from "@/lib/blob-upload";

type Cell = string | number | boolean | null | undefined;
type AuditRow = Record<string, Cell>;
type AuditTab = "overview" | "negative" | "below" | "issues" | "healthy" | "all" | "reports";

const MAPPED_FIELDS = [
  "Item",
  "Barcode",
  "Stock",
  "Cost",
  "Selling price",
  "Category",
  "Pack / unit",
] as const;

const SORT_FIELDS = [
  "Item",
  "Barcode",
  "Stock",
  "Cost",
  "Selling price",
  "Gross profit / unit",
  "Gross margin %",
] as const;

const COLUMNS = [
  "Status",
  "Item",
  "Barcode",
  "Category",
  "Stock",
  "Cost",
  "Selling price",
  "Gross profit / unit",
  "Gross margin %",
  "Issues",
  "Suggested action",
] as const;

const TABS: { value: AuditTab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "negative", label: "Negative" },
  { value: "below", label: "Below cost" },
  { value: "issues", label: "Data issues" },
  { value: "healthy", label: "Healthy" },
  { value: "all", label: "All items" },
  { value: "reports", label: "Report" },
];

type AuditResponse = {
  rows: AuditRow[];
  summary: Record<string, number>;
  mapping: Record<string, string | null>;
  source_columns: string[];
};

export default function MasterAuditWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [pathname, setPathname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [columns, setColumns] = useState<string[]>([]);
  const [tab, setTab] = useState<AuditTab>("overview");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<string>("Item");

  async function audit(path: string, map?: Record<string, string | null>) {
    const data = await sendJson<AuditResponse>("/api/audit/master/blob", { pathname: path, mapping: map });
    setRows(data.rows ?? []);
    setCounts(data.summary ?? {});
    setMapping(data.mapping ?? {});
    setColumns(data.source_columns ?? []);
  }

  async function run() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const stored = await uploadPrivateFile(file);
      setPathname(stored.pathname);
      await audit(stored.pathname);
      toast.success("Masterlist audit complete.");
    } catch (caught) {
      const message = errorMessage(caught, "Audit failed.");
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function remap() {
    if (!pathname) return;
    setBusy(true);
    setError("");
    try {
      await audit(pathname, mapping);
      toast.success("Column mapping applied.");
    } catch (caught) {
      setError(errorMessage(caught, "Mapping failed."));
    } finally {
      setBusy(false);
    }
  }

  const categories = useMemo(
    () => ["All", ...Array.from(new Set(rows.map((row) => String(row.Category || "Uncategorised")))).sort()],
    [rows],
  );

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (tab === "negative" && !row["Negative stock"]) return false;
        if (tab === "below" && !row["Below cost"]) return false;
        if (tab === "issues" && !(row["Missing cost"] || row["Missing selling price"] || row["Duplicate barcode"])) {
          return false;
        }
        if (tab === "healthy" && row.Status !== "Healthy") return false;
        if (category !== "All" && row.Category !== category) return false;
        if (
          search &&
          !String(row.Item || "").toLowerCase().includes(search) &&
          !String(row.Barcode || "").toLowerCase().includes(search)
        ) {
          return false;
        }
        return true;
      })
      .sort((left, right) =>
        String(left[sort] ?? "").localeCompare(String(right[sort] ?? ""), undefined, { numeric: true }),
      );
  }, [rows, tab, category, query, sort]);

  async function exportReport() {
    setBusy(true);
    try {
      const { blob } = await downloadBlob("/api/audit/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: visible }),
      });
      saveBlob(blob, "STK-ADJ-Master-Audit.xlsx");
      toast.success("Audit report exported.");
    } catch (caught) {
      setError(errorMessage(caught, "Export failed."));
    } finally {
      setBusy(false);
    }
  }

  const exportButton = (
    <Button variant="outline" size="sm" onClick={exportReport} disabled={busy || visible.length === 0}>
      <Download />
      Export {visible.length ? formatNumber(visible.length) : ""} rows
    </Button>
  );

  return (
    <div className="space-y-4">
      <SectionCard
        title="Upload iTrade masterlist"
        description="Read-only audit. No inventory quantities or item-master records are changed."
        actions={
          <BusyButton busy={busy} disabled={!file} onClick={run}>
            <ScanSearch />
            {busy ? "Auditing…" : "Run master audit"}
          </BusyButton>
        }
      >
        <FileDrop
          accept=".csv,text/csv"
          label="Masterlist CSV"
          hint="Exported from iTrade"
          file={file}
          onFile={(selection) => {
            setFile(selection);
            setRows([]);
            setPathname("");
          }}
          disabled={busy}
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
      </SectionCard>

      {busy && !counts ? <StatSkeleton /> : null}

      {counts ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Object.entries(counts).map(([key, value]) => (
              <StatCard
                key={key}
                label={key.replaceAll("_", " ")}
                value={formatNumber(value)}
              />
            ))}
          </div>

          <SectionCard
            title="Column mapping"
            description="Automatic detection is editable. Re-run the audit after changing mappings."
            actions={
              <Button variant="outline" size="sm" onClick={remap} disabled={busy || !pathname}>
                <RefreshCw />
                Apply mapping
              </Button>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {MAPPED_FIELDS.map((field) => (
                <Field key={field} label={field}>
                  <Select
                    value={mapping[field] ?? "__none__"}
                    onValueChange={(value) =>
                      setMapping((current) => ({ ...current, [field]: value === "__none__" ? null : value }))
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Not mapped" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Not mapped</SelectItem>
                      {columns.map((column) => (
                        <SelectItem key={column} value={column}>
                          {column}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="Audit results"
            description="Critical: negative stock and selling below cost. Investigate: missing or duplicate master data."
            actions={tab === "overview" ? null : exportButton}
          >
            <Tabs value={tab} onValueChange={(value) => setTab(value as AuditTab)}>
              <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
                {TABS.map((item) => (
                  <TabsTrigger key={item.value} value={item.value} className="text-xs">
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            {tab === "overview" ? (
              <div className="space-y-3">
                <Notice tone="warning" title="Interpretation">
                  Healthy means no issue was detected by the mapped checks; it is not a physical stock
                  verification. Largest deficits and below-cost gaps are available in the filtered lists.
                </Notice>
                <Notice tone="info">Exports always include the currently filtered result set.</Notice>
              </div>
            ) : null}

            {tab === "reports" ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Export the current filtered rows to a formatted Excel report.
                </p>
                {exportButton}
              </div>
            ) : null}

            {tab !== "overview" && tab !== "reports" ? (
              <>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input
                    placeholder="Search item or barcode"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="sm:max-w-xs"
                  />
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger className="w-full sm:w-[190px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={sort} onValueChange={setSort}>
                    <SelectTrigger className="w-full sm:w-[190px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SORT_FIELDS.map((option) => (
                        <SelectItem key={option} value={option}>
                          Sort: {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Badge variant="secondary" className="ml-auto w-fit">
                    {formatNumber(visible.length)} matching rows
                  </Badge>
                </div>

                {visible.length === 0 ? (
                  <EmptyState>No rows match the current filters.</EmptyState>
                ) : (
                  <ScrollArea className="h-[540px] rounded-lg border border-border">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-card">
                        <TableRow>
                          {COLUMNS.map((column) => (
                            <TableHead key={column} className="whitespace-nowrap text-xs">
                              {column}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visible.map((row, index) => (
                          <TableRow key={`${row.Barcode ?? "row"}-${index}`}>
                            <TableCell className="whitespace-nowrap text-xs">
                              <Badge
                                variant={
                                  row.Status === "Healthy"
                                    ? "secondary"
                                    : row.Status === "Critical"
                                      ? "destructive"
                                      : "outline"
                                }
                              >
                                {row.Status ?? "—"}
                              </Badge>
                            </TableCell>
                            <TableCell className="max-w-[280px] truncate text-xs">{row.Item}</TableCell>
                            <TableCell className="whitespace-nowrap font-mono text-xs">{row.Barcode}</TableCell>
                            <TableCell className="whitespace-nowrap text-xs">{row.Category ?? "—"}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{row.Stock ?? "—"}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{row.Cost ?? "—"}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {row["Selling price"] ?? "—"}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {row["Gross profit / unit"] ?? "—"}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {row["Gross margin %"] == null
                                ? "—"
                                : `${Number(row["Gross margin %"]).toFixed(2)}%`}
                            </TableCell>
                            <TableCell className="max-w-[220px] text-xs text-muted-foreground">
                              {row.Issues || "—"}
                            </TableCell>
                            <TableCell className="max-w-[220px] text-xs text-muted-foreground">
                              {row["Suggested action"] || "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <ScrollBar orientation="horizontal" />
                  </ScrollArea>
                )}
              </>
            ) : null}
          </SectionCard>
        </>
      ) : (
        <EmptyState>Run the audit to see issue counts, column mapping and filtered item lists.</EmptyState>
      )}
    </div>
  );
}
