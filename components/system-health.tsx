"use client";

import { Activity, CheckCircle2, Database, Loader2, RefreshCw, XCircle } from "lucide-react";

import { DataTable, useIntelStatus } from "@/components/intel-shared";
import { BusyButton, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/api";

/** What the ingestion agent must copy. Shown on screen so nobody invents it. */
const REQUIRED = [
  {
    table: "stox_movements",
    fields: "txn_type, txn_date, branch_code, item_key, base_qty, unit, conversion, unit_cost, unit_price, source_table, source_doc_no, source_line_no",
    note: "One row per iTrade transaction line, already converted to base units. Only verified types are used: GRN, SALES, SALES_RETURN, PURCHASE_RETURN, TRANSFER_IN, TRANSFER_OUT, ADJUSTMENT_POS, ADJUSTMENT_NEG, DAMAGE.",
  },
  {
    table: "stox_stock_snapshots",
    fields: "snapshot_date, branch_code, item_key, qty, value",
    note: "Closing stock per item, per branch, per day. Without these the actual closing stock is unknown and no discrepancy is confirmed.",
  },
  {
    table: "stox_branch_prices",
    fields: "branch_code, item_key, selling_price, cost_price, effective_from",
    note: "Branch selling price and cost. Used for variance value, below-cost sales and price checks.",
  },
  {
    table: "stox_ingest_runs",
    fields: "started_at, finished_at, status, rows_read, rows_written, message",
    note: "One row per 2 AM run, so this screen can show the last successful load and any failed record count.",
  },
];

export default function SystemHealthWorkspace() {
  const { status, error, busy, migrating, reload, migrate } = useIntelStatus();

  if (error) {
    return (
      <SectionCard title="System health" description="The local service did not answer.">
        <Notice tone="error">{error}</Notice>
        <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Check again
        </Button>
      </SectionCard>
    );
  }

  const counts = status?.counts ?? {};
  const last = status?.last_ingest;

  return (
    <div className="space-y-4">
      <SectionCard
        title="System health"
        description="Supabase sync, the last successful ingestion, data completeness and the last reconciliation. These values come from the database, not from the app."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Check again
            </Button>
            <BusyButton busy={migrating} size="sm" onClick={migrate}>
              <Database />
              Apply Stox migration
            </BusyButton>
          </>
        }
      >
        {!status ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading the database…
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Supabase sync"
                value={status.schema_ready ? "Ready" : "Tables missing"}
                icon={status.schema_ready ? CheckCircle2 : XCircle}
                note={status.schema_ready ? "All Stox tables exist" : "Apply the migration"}
              />
              <StatCard
                label="Movements stored"
                value={formatNumber(counts.movements ?? 0)}
                icon={Activity}
                note={status.movement_range ? `${status.movement_range.from ?? "—"} to ${status.movement_range.to ?? "—"}` : "No range yet"}
              />
              <StatCard
                label="Snapshots stored"
                value={formatNumber(counts.snapshots ?? 0)}
                note={status.last_snapshot?.date ? `Latest ${status.last_snapshot.date}` : "None yet"}
              />
              <StatCard
                label="Findings open"
                value={formatNumber(counts.issues ?? 0)}
                note={`${formatNumber(counts.runs ?? 0)} reconciliation run(s)`}
              />
            </div>

            {status.detail ? (
              <Notice tone="error" title="Source data is not complete">
                {status.detail}
              </Notice>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-2">
              <DataTable
                rows={[
                  {
                    check: "Last successful ingestion",
                    value: last
                      ? `${last.status} · ${last.finished_at ?? last.started_at ?? "—"}`
                      : "No ingest run recorded",
                  },
                  {
                    check: "Rows read / written",
                    value: last ? `${formatNumber(last.rows_read)} / ${formatNumber(last.rows_written)}` : "—",
                  },
                  {
                    check: "Processing message",
                    value: last?.message ?? "—",
                  },
                  {
                    check: "Data completeness",
                    value:
                      (counts.movements ?? 0) > 0 && (counts.snapshots ?? 0) > 0
                        ? "Movements and snapshots both present"
                        : "Movements or snapshots missing",
                  },
                  {
                    check: "Last reconciliation",
                    value: status.last_reconciliation
                      ? `${status.last_reconciliation.report_date} · ${status.last_reconciliation.branch_code} · ${status.last_reconciliation.variance_count} variance`
                      : "No run saved yet",
                  },
                ]}
                empty="No health rows."
                columns={[
                  { key: "check", label: "Check" },
                  { key: "value", label: "Value", className: "whitespace-normal" },
                ]}
              />
              <DataTable
                rows={Object.entries(status.tables ?? {}).map(([table, present]) => ({
                  table,
                  state: present ? "present" : "missing",
                }))}
                empty="No table information."
                columns={[
                  { key: "table", label: "Table" },
                  {
                    key: "state",
                    label: "State",
                    render: (row) => (
                      <Badge
                        variant="outline"
                        className={
                          row.state === "present"
                            ? "border-success/40 bg-success/10 text-success"
                            : "border-destructive/40 bg-destructive/10 text-destructive"
                        }
                      >
                        {String(row.state)}
                      </Badge>
                    ),
                  },
                ]}
              />
            </div>
          </>
        )}
      </SectionCard>

      <SectionCard
        title="Source data the ingestion agent must add"
        description="STOX reads Supabase only and never connects to iTrade. If a field below is empty, the matching module cannot calculate anything for it."
      >
        <div className="space-y-3">
          {REQUIRED.map((item) => (
            <div key={item.table} className="rounded-lg border border-border p-3">
              <p className="font-mono text-xs font-medium">{item.table}</p>
              <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {item.fields}
              </p>
              <p className="mt-2 text-xs leading-relaxed">{item.note}</p>
            </div>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          The migration creates these tables with the columns above, indexes and one unique key per
          source document line, so a second 2 AM run updates rows instead of copying them.
        </p>
      </SectionCard>
    </div>
  );
}
