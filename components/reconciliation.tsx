"use client";

import { useEffect, useState } from "react";
import { Loader2, PlayCircle, Save } from "lucide-react";
import { toast } from "sonner";

import {
  BranchSelect,
  DataTable,
  Pager,
  Pager as PageBar,
  SearchBox,
  SeverityBadge,
  SourceGate,
  useIntel,
  useIntelStatus,
} from "@/components/intel-shared";
import { BusyButton, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency, formatNumber, sendJson } from "@/lib/api";
import { today } from "@/lib/intel";
import type { Branch, ReconResponse, Row, RunsResponse } from "@/lib/intel";

export default function ReconciliationWorkspace() {
  const { status, error, migrating, migrate, reload: reloadStatus } = useIntelStatus();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branch, setBranch] = useState("");
  const [day, setDay] = useState(today());
  const [state, setState] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [activeRun, setActiveRun] = useState<string | null>(null);

  const recon = useIntel<ReconResponse>(
    status?.schema_ready
      ? `/api/intel/reconciliation?report_date=${day}&branch=${branch}&status=${state}` +
        `&q=${encodeURIComponent(search)}&page=${page}&size=100`
      : null,
  );
  const runs = useIntel<RunsResponse>(status?.schema_ready ? "/api/intel/reconciliation/runs?size=25" : null);
  const runLines = useIntel<{ total: number; rows: Row[] }>(
    activeRun ? `/api/intel/reconciliation/runs/${activeRun}?size=200` : null,
  );

  useEffect(() => {
    if (!status?.schema_ready) return;
    let live = true;
    fetch("/api/intel/branches", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((data: Branch[]) => {
        if (!live) return;
        const list = Array.isArray(data) ? data : [];
        setBranches(list);
        setBranch((current) => current || list[0]?.code || "");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [status?.schema_ready]);

  async function save() {
    setSaving(true);
    try {
      const result = await sendJson<{ id: string; summary: { lines: number } }>(
        "/api/intel/reconciliation/run",
        { report_date: day, branch },
      );
      toast.success(
        result.summary.lines > 0
          ? `Saved ${result.summary.lines} reconciled lines.`
          : "The run saved, but no item had both stock and transactions on this day.",
      );
      await Promise.all([runs.reload(), reloadStatus()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The reconciliation could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  const summary = recon.data?.summary;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Stock reconciliation"
        description="Opening stock plus every stock-in line, minus every stock-out line, compared with the actual closing snapshot. A line is marked incomplete when a snapshot or a transaction is missing."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void recon.reload();
              void runs.reload();
            }}
            disabled={recon.busy}
          >
            {recon.busy ? <Loader2 className="animate-spin" /> : <PlayCircle />}
            Recalculate
          </Button>
        }
      >
        <SourceGate
          status={status}
          error={error}
          needs={["stox_movements", "stox_stock_snapshots", "stox_reconciliation_runs"]}
          onMigrate={migrate}
          migrating={migrating}
        >
          <Tabs defaultValue="day">
            <TabsList>
              <TabsTrigger value="day">For a day</TabsTrigger>
              <TabsTrigger value="history">Saved runs</TabsTrigger>
            </TabsList>

            <TabsContent value="day" className="space-y-4 pt-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor="recon-branch">
                    Branch
                  </label>
                  <BranchSelect branches={branches} value={branch} onChange={setBranch} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor="recon-day">
                    Report day
                  </label>
                  <Input
                    id="recon-day"
                    type="date"
                    value={day}
                    onChange={(event) => setDay(event.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </div>
                <select
                  aria-label="Status"
                  value={state}
                  onChange={(event) => {
                    setState(event.target.value);
                    setPage(1);
                  }}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">All lines</option>
                  <option value="variance">Variance only</option>
                  <option value="incomplete">Incomplete only</option>
                  <option value="matched">Matched only</option>
                </select>
                <SearchBox
                  value={query}
                  onChange={setQuery}
                  onSubmit={() => {
                    setSearch(query);
                    setPage(1);
                  }}
                  placeholder="Item, barcode or title"
                />
                <BusyButton busy={saving} size="sm" onClick={save} disabled={!branch}>
                  <Save />
                  Save this run
                </BusyButton>
              </div>

              {!branch ? (
                <Notice tone="warning">
                  Choose a branch. One run covers one branch and one day, because stock is counted per
                  branch.
                </Notice>
              ) : null}
              {recon.data?.detail ? (
                <Notice tone="error" title="Nothing to reconcile">
                  {recon.data.detail}
                </Notice>
              ) : null}
              {recon.error ? <Notice tone="error">{recon.error}</Notice> : null}

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <StatCard label="Lines" value={formatNumber(summary?.lines ?? 0)} />
                <StatCard label="Matched" value={formatNumber(summary?.matched ?? 0)} />
                <StatCard label="Variance" value={formatNumber(summary?.variance ?? 0)} />
                <StatCard label="Incomplete" value={formatNumber(summary?.incomplete ?? 0)} />
                <StatCard
                  label="Variance value"
                  value={formatCurrency(summary?.variance_value ?? 0)}
                  note="Units × average cost"
                />
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">
                Opening stock comes from the last snapshot before this day
                {recon.data?.opening_from ? ` (${recon.data.opening_from})` : ""}. Expected closing =
                opening + GRN + sales returns + transfer receipts + positive adjustments − sales −
                purchase returns − transfer issues − damages − negative adjustments. Variance = actual
                closing − expected closing.
              </p>

              <DataTable
                rows={(recon.data?.rows ?? []) as Row[]}
                empty="No reconciliation lines for this branch and day."
                columns={[
                  { key: "item_key", label: "Item" },
                  { key: "item_title", label: "Title" },
                  {
                    key: "opening_qty",
                    label: "Opening",
                    numeric: true,
                    render: (row) => formatNumber(row.opening_qty, 2),
                  },
                  { key: "grn_qty", label: "GRN", numeric: true, render: (row) => formatNumber(row.grn_qty, 2) },
                  {
                    key: "sales_qty",
                    label: "Sales",
                    numeric: true,
                    render: (row) => formatNumber(row.sales_qty, 2),
                  },
                  {
                    key: "returns",
                    label: "In returns",
                    numeric: true,
                    render: (row) =>
                      formatNumber(
                        Number(row.sales_return_qty ?? 0) + Number(row.purchase_return_qty ?? 0),
                        2,
                      ),
                  },
                  {
                    key: "transfers",
                    label: "Transfers net",
                    numeric: true,
                    render: (row) =>
                      formatNumber(Number(row.transfer_in_qty ?? 0) - Number(row.transfer_out_qty ?? 0), 2),
                  },
                  {
                    key: "adjustments",
                    label: "Adjustments net",
                    numeric: true,
                    render: (row) =>
                      formatNumber(
                        Number(row.adjustment_pos_qty ?? 0) - Number(row.adjustment_neg_qty ?? 0),
                        2,
                      ),
                  },
                  {
                    key: "expected_qty",
                    label: "Expected",
                    numeric: true,
                    render: (row) => formatNumber(row.expected_qty, 2),
                  },
                  {
                    key: "actual_qty",
                    label: "Actual",
                    numeric: true,
                    render: (row) => formatNumber(row.actual_qty, 2),
                  },
                  {
                    key: "variance_qty",
                    label: "Variance",
                    numeric: true,
                    render: (row) => formatNumber(row.variance_qty, 2),
                  },
                  {
                    key: "variance_value",
                    label: "Value",
                    numeric: true,
                    render: (row) => formatCurrency(row.variance_value),
                  },
                  {
                    key: "status",
                    label: "Status",
                    render: (row) => <SeverityBadge value={String(row.status ?? "")} />,
                  },
                  { key: "note", label: "Note", className: "max-w-[280px] whitespace-normal" },
                ]}
              />
              <PageBar
                page={recon.data?.page ?? 1}
                size={recon.data?.size ?? 100}
                total={recon.data?.total ?? 0}
                onPage={setPage}
                busy={recon.busy}
              />
            </TabsContent>

            <TabsContent value="history" className="space-y-3 pt-3">
              <DataTable
                rows={(runs.data?.rows ?? []) as unknown as Row[]}
                empty="No saved runs yet. Save a run on the first tab."
                columns={[
                  {
                    key: "report_date",
                    label: "Day",
                    render: (row) => (
                      <button
                        type="button"
                        className="hover:underline"
                        onClick={() => setActiveRun(String(row.id))}
                      >
                        {String(row.report_date ?? "—")}
                      </button>
                    ),
                  },
                  { key: "branch_code", label: "Branch" },
                  { key: "line_count", label: "Lines", numeric: true },
                  { key: "matched_count", label: "Matched", numeric: true },
                  { key: "variance_count", label: "Variance", numeric: true },
                  { key: "incomplete_count", label: "Incomplete", numeric: true },
                  {
                    key: "variance_value",
                    label: "Variance value",
                    numeric: true,
                    render: (row) => formatCurrency(row.variance_value),
                  },
                  { key: "created_at", label: "Saved at", className: "whitespace-nowrap" },
                ]}
              />
              <Pager
                page={runs.data?.page ?? 1}
                size={runs.data?.size ?? 25}
                total={runs.data?.total ?? 0}
                onPage={() => undefined}
                busy={runs.busy}
              />
            </TabsContent>
          </Tabs>
        </SourceGate>
      </SectionCard>

      {activeRun ? (
        <SectionCard
          title="Saved run lines"
          description="These rows are the stored calculation. They do not change when the source data changes."
          actions={
            <Button variant="ghost" size="sm" onClick={() => setActiveRun(null)}>
              Close
            </Button>
          }
        >
          <DataTable
            rows={(runLines.data?.rows ?? []) as Row[]}
            empty="This run has no lines."
            columns={[
              { key: "branch_code", label: "Branch" },
              { key: "item_key", label: "Item" },
              { key: "opening_qty", label: "Opening", numeric: true },
              { key: "expected_qty", label: "Expected", numeric: true },
              { key: "actual_qty", label: "Actual", numeric: true },
              { key: "variance_qty", label: "Variance", numeric: true },
              {
                key: "variance_value",
                label: "Value",
                numeric: true,
                render: (row) => formatCurrency(row.variance_value),
              },
              {
                key: "status",
                label: "Status",
                render: (row) => <SeverityBadge value={String(row.status ?? "")} />,
              },
              { key: "note", label: "Note", className: "max-w-[280px] whitespace-normal" },
            ]}
          />
        </SectionCard>
      ) : null}
    </div>
  );
}
