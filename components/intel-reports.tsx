"use client";

import { useState } from "react";
import { Download, ScrollText } from "lucide-react";

import { DataTable, SearchBox, SourceGate, useIntel, useIntelStatus, cell } from "@/components/intel-shared";
import { Notice, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { saveBlob } from "@/lib/api";
import type { ReportResponse, Row } from "@/lib/intel";

const REPORTS = [
  { kind: "daily-reconciliation", label: "Daily reconciliation" },
  { kind: "historical-reconciliation", label: "Historical reconciliation" },
  { kind: "item-discrepancy", label: "Item discrepancy" },
  { kind: "branch-comparison", label: "Branch comparison" },
  { kind: "negative-stock", label: "Negative stock" },
  { kind: "cost-anomaly", label: "Cost anomaly" },
  { kind: "data-quality", label: "Data quality" },
];

function toCsv(columns: string[], rows: Row[]): string {
  const escape = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns.join(","), ...rows.map((row) => columns.map((key) => escape(row[key])).join(","))].join(
    "\n",
  );
}

export default function IntelReportsWorkspace() {
  const { status, error, migrating, migrate } = useIntelStatus();
  const [kind, setKind] = useState("daily-reconciliation");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  const report = useIntel<ReportResponse>(
    status?.schema_ready ? `/api/intel/report?kind=${kind}&limit=2000` : null,
  );

  const rows = (report.data?.rows ?? []).filter((row) => {
    if (!search.trim()) return true;
    const needle = search.trim().toLowerCase();
    return Object.values(row).some((value) => String(value ?? "").toLowerCase().includes(needle));
  });
  const columns = report.data?.columns ?? [];

  function download() {
    const csv = toCsv(columns, rows);
    saveBlob(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }), `${kind}.csv`);
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Reports"
        description="Every report is a query over saved rows. Nothing is estimated and no row is added by hand."
        actions={
          <>
            <select
              aria-label="Report"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
              className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              {REPORTS.map((item) => (
                <option key={item.kind} value={item.kind}>
                  {item.label}
                </option>
              ))}
            </select>
            <SearchBox
              value={query}
              onChange={setQuery}
              onSubmit={() => setSearch(query)}
              placeholder="Filter the rows"
            />
            <Button variant="outline" size="sm" onClick={download} disabled={rows.length === 0}>
              <Download />
              CSV
            </Button>
          </>
        }
      >
        <SourceGate
          status={status}
          error={error}
          needs={["stox_issues"]}
          onMigrate={migrate}
          migrating={migrating}
        >
          {report.data ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                <ScrollText className="size-4" />
                {report.data.title}
              </span>
              <span className="text-xs text-muted-foreground">
                {rows.length.toLocaleString()} row{rows.length === 1 ? "" : "s"}
              </span>
            </div>
          ) : null}
          {report.data?.detail ? <Notice tone="warning">{report.data.detail}</Notice> : null}
          {report.error ? <Notice tone="error">{report.error}</Notice> : null}

          <DataTable
            rows={rows}
            empty="This report has no rows yet."
            columns={columns.map((key) => ({
              key,
              label: key.replaceAll("_", " "),
              numeric: rows.some((row) => typeof row[key] === "number"),
              render: (row) => cell(row[key]),
            }))}
          />
        </SourceGate>
      </SectionCard>
    </div>
  );
}
