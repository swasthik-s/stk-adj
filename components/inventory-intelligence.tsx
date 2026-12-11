"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, Boxes, Layers3 } from "lucide-react";

import {
  BranchSelect,
  DataTable,
  Pager,
  SearchBox,
  SourceGate,
  useIntel,
  useIntelStatus,
} from "@/components/intel-shared";
import { Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Input } from "@/components/ui/input";
import { label, MOVEMENT_LABELS } from "@/lib/intel";
import type { Branch, MovementsResponse } from "@/lib/intel";
import { formatCurrency, formatNumber } from "@/lib/api";

export default function InventoryIntelligenceWorkspace() {
  const { status, error, migrating, migrate } = useIntelStatus();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [type, setType] = useState("");
  const [branch, setBranch] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const url =
    `/api/intel/movements?txn_type=${type}&branch=${branch}` +
    `&since=${since}&until=${until}&q=${encodeURIComponent(search)}&page=${page}&size=50`;
  const movements = useIntel<MovementsResponse>(status?.schema_ready ? url : null);

  useEffect(() => {
    if (!status?.schema_ready) return;
    let live = true;
    fetch("/api/intel/branches", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((data: Branch[]) => {
        if (live) setBranches(Array.isArray(data) ? data : []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [status?.schema_ready]);

  const totals = movements.data?.by_type ?? [];
  const stockIn = totals
    .filter((row) => ["GRN", "SALES_RETURN", "TRANSFER_IN", "ADJUSTMENT_POS"].includes(row.txn_type))
    .reduce((sum, row) => sum + Number(row.qty ?? 0), 0);
  const stockOut = totals
    .filter((row) => ["SALES", "PURCHASE_RETURN", "TRANSFER_OUT", "DAMAGE", "ADJUSTMENT_NEG"].includes(row.txn_type))
    .reduce((sum, row) => sum + Number(row.qty ?? 0), 0);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Inventory intelligence"
        description="Stock movement history from the iTrade transactions: goods received, sales, both kinds of return, adjustments, transfers and damages. Every quantity is in base units."
        actions={
          <>
            <SearchBox
              value={query}
              onChange={setQuery}
              onSubmit={() => {
                setSearch(query);
                setPage(1);
              }}
              placeholder="Item, barcode or document"
            />
            <select
              aria-label="Transaction type"
              value={type}
              onChange={(event) => {
                setType(event.target.value);
                setPage(1);
              }}
              className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              <option value="">All types</option>
              {Object.keys(MOVEMENT_LABELS).map((code) => (
                <option key={code} value={code}>
                  {MOVEMENT_LABELS[code]}
                </option>
              ))}
            </select>
            <BranchSelect
              branches={branches}
              value={branch}
              onChange={(value) => {
                setBranch(value);
                setPage(1);
              }}
            />
            <Input
              type="date"
              aria-label="From"
              value={since}
              onChange={(event) => {
                setSince(event.target.value);
                setPage(1);
              }}
              className="h-8 w-36 text-xs"
            />
            <Input
              type="date"
              aria-label="To"
              value={until}
              onChange={(event) => {
                setUntil(event.target.value);
                setPage(1);
              }}
              className="h-8 w-36 text-xs"
            />
          </>
        }
      >
        <SourceGate
          status={status}
          error={error}
          needs={["stox_movements"]}
          onMigrate={migrate}
          migrating={migrating}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Movement lines"
              value={formatNumber(movements.data?.total ?? 0)}
              icon={ArrowLeftRight}
              note="For the current filter"
            />
            <StatCard label="Quantity in" value={formatNumber(stockIn, 2)} icon={Boxes} />
            <StatCard label="Quantity out" value={formatNumber(stockOut, 2)} icon={Boxes} />
            <StatCard
              label="Branches with movement"
              value={formatNumber(movements.data?.by_branch?.length ?? 0)}
              icon={Layers3}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <DataTable
              rows={(movements.data?.by_type ?? []) as unknown as Record<string, string | number | boolean | null>[]}
              empty="No transactions match this filter."
              columns={[
                {
                  key: "txn_type",
                  label: "Type",
                  render: (row) => label(MOVEMENT_LABELS, String(row.txn_type ?? "")),
                },
                { key: "lines", label: "Lines", numeric: true },
                {
                  key: "qty",
                  label: "Base quantity",
                  numeric: true,
                  render: (row) => formatNumber(row.qty, 2),
                },
                {
                  key: "value",
                  label: "Cost value",
                  numeric: true,
                  render: (row) => formatCurrency(row.value),
                },
              ]}
            />
            <DataTable
              rows={(movements.data?.by_branch ?? []) as unknown as Record<string, string | number | boolean | null>[]}
              empty="No branch has a transaction for this filter."
              columns={[
                { key: "branch_code", label: "Branch" },
                { key: "lines", label: "Lines", numeric: true },
                {
                  key: "qty",
                  label: "Base quantity",
                  numeric: true,
                  render: (row) => formatNumber(row.qty, 2),
                },
              ]}
            />
          </div>

          {movements.error ? <Notice tone="error">{movements.error}</Notice> : null}

          <DataTable
            rows={(movements.data?.rows ?? []) as unknown as Record<string, string | number | boolean | null>[]}
            empty="No transactions. The ingestion agent has not copied iTrade movements to stox_movements yet."
            columns={[
              { key: "txn_date", label: "Day" },
              { key: "branch_code", label: "Branch" },
              {
                key: "txn_type",
                label: "Type",
                render: (row) => label(MOVEMENT_LABELS, String(row.txn_type ?? "")),
              },
              { key: "item_key", label: "Item" },
              { key: "title", label: "Title" },
              { key: "barcode", label: "Barcode" },
              {
                key: "base_qty",
                label: "Base qty",
                numeric: true,
                render: (row) => formatNumber(row.base_qty, 2),
              },
              {
                key: "unit",
                label: "Unit",
                render: (row) => `${String(row.unit ?? "—")} · CF ${String(row.conversion ?? "—")}`,
              },
              {
                key: "unit_cost",
                label: "Cost",
                numeric: true,
                render: (row) => formatCurrency(row.unit_cost),
              },
              { key: "source_doc_no", label: "Document" },
            ]}
          />
          <Pager
            page={movements.data?.page ?? 1}
            size={movements.data?.size ?? 50}
            total={movements.data?.total ?? 0}
            onPage={setPage}
            busy={movements.busy}
          />
        </SourceGate>
      </SectionCard>

      <SectionCard
        title="Daily stock snapshots"
        description="The reconciliation uses these rows as the actual closing stock. Each item has one row per branch per day."
      >
        <DataTable
          rows={
            status
              ? [
                  {
                    table: "stox_stock_snapshots",
                    rows: status.counts?.snapshots ?? 0,
                    last_day: status.last_snapshot?.date ?? "—",
                    branches: status.last_snapshot?.branches ?? 0,
                  },
                ]
              : []
          }
          empty="Reading the snapshot table…"
          columns={[
            { key: "table", label: "Table" },
            { key: "rows", label: "Rows", numeric: true },
            { key: "last_day", label: "Latest day" },
            { key: "branches", label: "Branches", numeric: true },
          ]}
        />
      </SectionCard>
    </div>
  );
}
