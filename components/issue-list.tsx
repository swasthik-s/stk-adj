"use client";

import { useState } from "react";
import { Loader2, RefreshCw, ScanSearch } from "lucide-react";
import { toast } from "sonner";

import {
  DataTable,
  Pager,
  SearchBox,
  SeverityBadge,
  SourceGate,
  useIntel,
  useIntelStatus,
} from "@/components/intel-shared";
import { BusyButton, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { errorMessage, formatCurrency, formatNumber, sendJson } from "@/lib/api";
import type { DetectResponse, IssueRow, IssuesResponse } from "@/lib/intel";
import type { Row } from "@/lib/intel";

export function IssueList({
  kind,
  title,
  description,
  labels,
}: {
  kind: "exception" | "quality";
  title: string;
  description: string;
  labels: Record<string, string>;
}) {
  const { status, error, migrating, migrate, reload: reloadStatus } = useIntelStatus();
  const [code, setCode] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [detecting, setDetecting] = useState(false);

  const issues = useIntel<IssuesResponse>(
    status?.schema_ready
      ? `/api/intel/issues?kind=${kind}&code=${code}&q=${encodeURIComponent(search)}&page=${page}&size=50`
      : null,
  );

  async function detect() {
    setDetecting(true);
    try {
      const result = await sendJson<DetectResponse>("/api/intel/detect", {});
      toast.success(`${result.total} finding(s) written from the current source rows.`);
      await Promise.all([issues.reload(), reloadStatus()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The detection run failed."));
    } finally {
      setDetecting(false);
    }
  }

  const codes = (issues.data?.by_code ?? []).filter((row) => row.kind === kind);

  return (
    <div className="space-y-4">
      <SectionCard
        title={title}
        description={description}
        actions={
          <>
            <select
              aria-label="Finding"
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setPage(1);
              }}
              className="h-8 max-w-56 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              <option value="">All findings</option>
              {codes.map((row) => (
                <option key={row.code} value={row.code}>
                  {labels[row.code] ?? row.code} ({row.n})
                </option>
              ))}
            </select>
            <SearchBox
              value={query}
              onChange={setQuery}
              onSubmit={() => {
                setSearch(query);
                setPage(1);
              }}
              placeholder="Item, barcode or detail"
            />
            <BusyButton busy={detecting} variant="outline" size="sm" onClick={detect}>
              {detecting ? <Loader2 className="animate-spin" /> : <ScanSearch />}
              Run detection
            </BusyButton>
          </>
        }
      >
        <SourceGate
          status={status}
          error={error}
          needs={kind === "quality" ? ["stox_issues"] : ["stox_issues", "stox_movements"]}
          onMigrate={migrate}
          migrating={migrating}
        >
          {issues.data && issues.data.total === 0 ? (
            <Notice tone="info" title="No finding stored yet">
              Detection reads the source tables and saves each finding. Press Run detection to build
              the list from the current data. A finding is never invented: each row names the source
              table it came from.
            </Notice>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Findings" value={formatNumber(issues.data?.total ?? 0)} />
            <StatCard
              label="Finding types"
              value={formatNumber(codes.length)}
              note="Codes with at least one row"
            />
            <StatCard
              label="Money at stake"
              value={formatCurrency(
                (issues.data?.by_code ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
              )}
            />
          </div>

          {issues.error ? <Notice tone="error">{issues.error}</Notice> : null}

          <DataTable
            rows={(issues.data?.rows ?? []) as unknown as Row[]}
            empty="No finding matches this filter."
            columns={[
              { key: "detected_at", label: "Found", className: "whitespace-nowrap" },
              {
                key: "code",
                label: "Finding",
                render: (row) => labels[String((row as IssueRow).code)] ?? String((row as IssueRow).code),
              },
              {
                key: "severity",
                label: "Severity",
                render: (row) => <SeverityBadge value={String((row as IssueRow).severity)} />,
              },
              { key: "branch_code", label: "Branch" },
              { key: "item_key", label: "Item" },
              { key: "item_title", label: "Title" },
              { key: "barcode", label: "Barcode" },
              { key: "detail", label: "Detail", className: "max-w-[360px] whitespace-normal" },
              {
                key: "amount",
                label: "Amount",
                numeric: true,
                render: (row) => formatCurrency((row as IssueRow).amount),
              },
              { key: "source_ref", label: "Source" },
            ]}
          />
          <Pager
            page={issues.data?.page ?? 1}
            size={issues.data?.size ?? 50}
            total={issues.data?.total ?? 0}
            onPage={setPage}
            busy={issues.busy}
          />
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              Detection stores only STOX findings. It never writes to a source table.
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void issues.reload()}
              disabled={issues.busy}
            >
              <RefreshCw />
              Reload
            </Button>
          </div>
        </SourceGate>
      </SectionCard>
    </div>
  );
}
