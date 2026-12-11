"use client";

import { useEffect, useState } from "react";
import { Barcode, Boxes, Loader2, PackageSearch, Tags } from "lucide-react";

import {
  DataTable,
  Pager,
  SearchBox,
  SourceGate,
  useIntel,
  useIntelStatus,
  cell,
} from "@/components/intel-shared";
import { Notice, SectionCard, StatCard, StatSkeleton } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatCurrency, formatNumber } from "@/lib/api";
import type { BarcodeRow, Branch, ItemProfile, ItemRow, ItemsResponse } from "@/lib/intel";

const MISSING_OPTIONS = [
  { value: "", label: "All items" },
  { value: "cost", label: "No branch cost" },
  { value: "stock", label: "No stock snapshot" },
  { value: "unit", label: "No unit or conversion" },
  { value: "barcode", label: "No barcode" },
];

export default function ItemIntelligenceWorkspace() {
  const { status, error, busy, migrating, reload, migrate } = useIntelStatus();
  const [tab, setTab] = useState("items");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [missing, setMissing] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);

  const items = useIntel<ItemsResponse>(
    `/api/intel/items?q=${encodeURIComponent(search)}&missing=${missing}&page=${page}&size=50`,
  );
  const barcodes = useIntel<{ total: number; page: number; size: number; rows: BarcodeRow[] }>(
    `/api/intel/barcodes?q=${encodeURIComponent(search)}&page=${page}&size=50`,
  );
  const profile = useIntel<ItemProfile>(
    selected ? `/api/intel/items/${encodeURIComponent(selected)}` : null,
  );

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

  function submit() {
    setSearch(query);
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Item intelligence"
        description="Complete item profiles from the Supabase product master: every barcode, the unit and conversion, and the branch price, cost and stock for each item. Large lists load one page at a time."
        actions={
          <>
            <SearchBox
              value={query}
              onChange={setQuery}
              onSubmit={submit}
              placeholder="Item no, title or barcode"
            />
            <select
              aria-label="Filter"
              value={missing}
              onChange={(event) => {
                setMissing(event.target.value);
                setPage(1);
              }}
              className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              {MISSING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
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
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Items in the master"
              value={items.busy && !items.data ? "…" : formatNumber(items.data?.total ?? 0)}
              icon={PackageSearch}
              note="From the products table"
            />
            <StatCard
              label="Barcodes indexed"
              value={
                barcodes.busy && !barcodes.data ? "…" : formatNumber(barcodes.data?.total ?? 0)
              }
              icon={Barcode}
              note="From product_identifiers"
            />
            <StatCard
              label="Branches with data"
              value={formatNumber(branches.length)}
              icon={Boxes}
              note="From outlets and stock rows"
            />
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="items">Items</TabsTrigger>
              <TabsTrigger value="barcodes">Barcode explorer</TabsTrigger>
            </TabsList>

            <TabsContent value="items" className="space-y-3 pt-2">
              {items.error ? (
                <Notice tone="error">{items.error}</Notice>
              ) : items.busy && !items.data ? (
                <StatSkeleton count={1} />
              ) : (
                <>
                  <DataTable
                    rows={(items.data?.items ?? []) as unknown as Record<string, string | number | boolean | null>[]}
                    empty="The product master has no rows. Load the item master first."
                    columns={[
                      { key: "item_no", label: "Item no" },
                      {
                        key: "title",
                        label: "Title",
                        render: (row) => (
                          <button
                            type="button"
                            className="text-left hover:underline"
                            onClick={() => setSelected(String((row as ItemRow).item_no ?? ""))}
                          >
                            {cell((row as ItemRow).title)}
                          </button>
                        ),
                      },
                      { key: "barcode", label: "Barcode" },
                      {
                        key: "unit",
                        label: "Unit",
                        render: (row) => (
                          <span>
                            {cell((row as ItemRow).unit)}
                            <span className="text-muted-foreground"> · CF {cell((row as ItemRow).cf)}</span>
                          </span>
                        ),
                      },
                      { key: "category", label: "Category" },
                      {
                        key: "barcode_count",
                        label: "Barcodes",
                        numeric: true,
                        render: (row) => formatNumber((row as ItemRow).barcode_count),
                      },
                      {
                        key: "price",
                        label: "Price",
                        numeric: true,
                        render: (row) =>
                          (row as ItemRow).price === null
                            ? "—"
                            : formatCurrency((row as ItemRow).price),
                      },
                      {
                        key: "stock",
                        label: "Stock",
                        numeric: true,
                        render: (row) =>
                          (row as ItemRow).stock === null ? "—" : formatNumber((row as ItemRow).stock, 2),
                      },
                    ]}
                  />
                  <Pager
                    page={items.data?.page ?? 1}
                    size={items.data?.size ?? 50}
                    total={items.data?.total ?? 0}
                    onPage={setPage}
                    busy={items.busy}
                  />
                </>
              )}
            </TabsContent>

            <TabsContent value="barcodes" className="space-y-3 pt-2">
              {barcodes.error ? (
                <Notice tone="error">{barcodes.error}</Notice>
              ) : (
                <DataTable
                  rows={(barcodes.data?.rows ?? []) as unknown as Record<string, string | number | boolean | null>[]}
                  empty="No barcode rows. The product_identifiers table is empty."
                  columns={[
                    { key: "barcode", label: "Barcode" },
                    { key: "identifier_type", label: "Type" },
                    { key: "item_no", label: "Item no" },
                    { key: "title", label: "Title" },
                    { key: "unit", label: "Unit" },
                    { key: "cf", label: "Conversion", numeric: true },
                    {
                      key: "is_primary",
                      label: "Primary",
                      render: (row) =>
                        (row as BarcodeRow).is_primary ? (
                          <Badge variant="outline">Primary</Badge>
                        ) : (
                          <span className="text-muted-foreground">No</span>
                        ),
                    },
                    {
                      key: "units_on_item",
                      label: "Units on item",
                      numeric: true,
                      render: (row) => formatNumber((row as BarcodeRow).units_on_item),
                    },
                  ]}
                />
              )}
              <Pager
                page={barcodes.data?.page ?? 1}
                size={barcodes.data?.size ?? 50}
                total={barcodes.data?.total ?? 0}
                onPage={setPage}
                busy={barcodes.busy}
              />
            </TabsContent>
          </Tabs>
        </SourceGate>
      </SectionCard>

      {selected ? (
        <SectionCard
          title={`Item profile · ${selected}`}
          description="Every barcode, the unit, branch prices and costs, stock per branch and movement totals."
          actions={
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
              Close
            </Button>
          }
        >
          {profile.error ? <Notice tone="error">{profile.error}</Notice> : null}
          {profile.busy && !profile.data ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading the profile…
            </div>
          ) : null}
          {profile.data ? (
            <div className="space-y-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">Title</dt>
                  <dd className="font-medium">{cell(profile.data.title)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Category</dt>
                  <dd className="font-medium">{cell(profile.data.category)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Unit / conversion</dt>
                  <dd className="font-medium">
                    {cell(profile.data.unit)} · {cell(profile.data.cf)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Master source</dt>
                  <dd className="font-medium">{cell(profile.data.master_source)}</dd>
                </div>
              </dl>

              <div>
                <h4 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Tags className="size-3.5" /> Barcodes
                </h4>
                <DataTable
                  rows={profile.data.identifiers as unknown as Record<string, string | number | boolean | null>[]}
                  empty="This item has no barcode rows."
                  columns={[
                    { key: "identifier_value", label: "Barcode" },
                    { key: "identifier_type", label: "Type" },
                    { key: "source_system", label: "Source" },
                    { key: "is_primary", label: "Primary" },
                  ]}
                />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <h4 className="mb-2 text-xs font-medium text-muted-foreground">Branch price and cost</h4>
                  <DataTable
                    rows={profile.data.prices as unknown as Record<string, string | number | boolean | null>[]}
                    empty="No branch price rows for this item. Add them to stox_branch_prices."
                    columns={[
                      { key: "branch_code", label: "Branch" },
                      {
                        key: "selling_price",
                        label: "Price",
                        numeric: true,
                        render: (row) => formatCurrency(row.selling_price),
                      },
                      {
                        key: "cost_price",
                        label: "Cost",
                        numeric: true,
                        render: (row) => formatCurrency(row.cost_price),
                      },
                      { key: "effective_from", label: "From" },
                    ]}
                  />
                </div>
                <div>
                  <h4 className="mb-2 text-xs font-medium text-muted-foreground">Stock per branch</h4>
                  <DataTable
                    rows={profile.data.stock as unknown as Record<string, string | number | boolean | null>[]}
                    empty="No stock snapshot for this item. Add them to stox_stock_snapshots."
                    columns={[
                      { key: "branch_code", label: "Branch" },
                      { key: "snapshot_date", label: "Day" },
                      {
                        key: "qty",
                        label: "Quantity",
                        numeric: true,
                        render: (row) => formatNumber(row.qty, 2),
                      },
                    ]}
                  />
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-xs font-medium text-muted-foreground">Movement totals</h4>
                <DataTable
                  rows={
                    profile.data.movement_totals as unknown as Record<string, string | number | boolean | null>[]
                  }
                  empty="No transactions for this item."
                  columns={[
                    { key: "branch_code", label: "Branch" },
                    { key: "txn_type", label: "Type" },
                    { key: "lines", label: "Lines", numeric: true },
                    {
                      key: "qty",
                      label: "Quantity",
                      numeric: true,
                      render: (row) => formatNumber(row.qty, 2),
                    },
                    { key: "first_day", label: "First day" },
                    { key: "last_day", label: "Last day" },
                  ]}
                />
              </div>
            </div>
          ) : null}
          {!profile.busy && !profile.data && !profile.error ? (
            <p className="text-sm text-muted-foreground">This item is not in the product master.</p>
          ) : null}
        </SectionCard>
      ) : null}

      {busy && !status ? <p className="text-xs text-muted-foreground">Reading the table list…</p> : null}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={reload} disabled={busy}>
          Recheck tables
        </Button>
      </div>
    </div>
  );
}
