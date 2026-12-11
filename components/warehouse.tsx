"use client";

import { useMemo, useState } from "react";
import { Boxes, Loader2, PackageCheck, RefreshCw, Save, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { BIN_KINDS, OPS_TABLES } from "@/lib/ops";
import type {
  Bin,
  BinStock,
  CountRow,
  PutawayRow,
  Receipt,
  SupplierReturn,
} from "@/lib/ops";
import type { Row } from "@/lib/intel";

export default function WarehouseWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const bins = useIntel<{ rows: Bin[] }>(ready ? "/api/ops/bins" : null);
  const receipts = useIntel<{ rows: Receipt[] }>(ready ? "/api/ops/receipts" : null);
  const putaway = useIntel<{ rows: PutawayRow[] }>(ready ? "/api/ops/putaway" : null);
  const counts = useIntel<{ rows: CountRow[] }>(ready ? "/api/ops/counts" : null);
  const returns = useIntel<{ rows: SupplierReturn[] }>(ready ? "/api/ops/returns" : null);
  const stock = useIntel<{ rows: BinStock[] }>(ready ? "/api/ops/bin-stock" : null);

  const [saving, setSaving] = useState(false);

  // ---- bin form ----
  const [binBranch, setBinBranch] = useState("OUT-001");
  const [binCode, setBinCode] = useState("");
  const [binKind, setBinKind] = useState("shelf");

  // ---- put-away form ----
  const [grnId, setGrnId] = useState("");
  const [putLine, setPutLine] = useState("");
  const [binId, setBinId] = useState("");
  const [putQty, setPutQty] = useState("");

  // ---- count form ----
  const [countBin, setCountBin] = useState("");
  const [countItem, setCountItem] = useState("");
  const [countQty, setCountQty] = useState("");

  // ---- return form ----
  const [returnGrn, setReturnGrn] = useState("");
  const [returnItem, setReturnItem] = useState("");
  const [returnQty, setReturnQty] = useState("");
  const [returnReason, setReturnReason] = useState("");

  const chosenReceipt = useMemo(
    () => (receipts.data?.rows ?? []).find((row) => row.id === grnId),
    [receipts.data, grnId],
  );
  const openLines = useMemo(
    () =>
      (chosenReceipt?.items ?? []).filter(
        (line) => Number(line.qty_received) - Number(line.placed) > 0.0001,
      ),
    [chosenReceipt],
  );
  const openReceipts = useMemo(
    () =>
      (receipts.data?.rows ?? []).filter(
        (row) => Number(row.received_qty) - Number(row.placed_qty) > 0.0001,
      ),
    [receipts.data],
  );
  const waiting = useMemo(
    () =>
      (receipts.data?.rows ?? []).reduce(
        (total, row) => total + Math.max(0, Number(row.received_qty) - Number(row.placed_qty)),
        0,
      ),
    [receipts.data],
  );
  const varianceLines = useMemo(
    () => (counts.data?.rows ?? []).reduce((total, row) => total + Number(row.variance_lines), 0),
    [counts.data],
  );

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([
        bins.reload(),
        receipts.reload(),
        putaway.reload(),
        counts.reload(),
        returns.reload(),
        stock.reload(),
      ]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveBin() {
    if (!binCode.trim()) {
      toast.error("Enter a bin code, for example A-01-3.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/bins", {
          branch_code: binBranch,
          code: binCode,
          kind: binKind,
        }),
      "Bin saved.",
    );
    if (ok) setBinCode("");
  }

  async function putAway() {
    const qty = Number(putQty);
    if (!grnId || !binId || !Number.isFinite(qty) || qty <= 0) {
      toast.error("Choose a receipt, a bin and the quantity placed.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/putaway", {
          grn_id: grnId,
          bin_id: binId,
          lines: [{ grn_line_id: putLine, qty }],
        }),
      "Put-away saved.",
    );
    if (ok) setPutQty("");
  }

  async function saveCount() {
    const qty = Number(countQty);
    if (!countBin || !countItem.trim() || !Number.isFinite(qty) || qty < 0) {
      toast.error("Choose a bin, an item and the counted quantity.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/counts", {
          bin_id: countBin,
          lines: [{ item_key: countItem.trim(), counted_qty: qty }],
        }),
      "Stock count posted.",
    );
    if (ok) {
      setCountItem("");
      setCountQty("");
    }
  }

  async function saveReturn() {
    const qty = Number(returnQty);
    if (!returnGrn || !returnItem.trim() || !Number.isFinite(qty) || qty <= 0) {
      toast.error("Choose a receipt and an item, then enter the quantity.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/returns", {
          grn_id: returnGrn,
          lines: [
            { item_key: returnItem.trim(), qty, reason: returnReason.trim() || undefined },
          ],
        }),
      "Return to supplier saved and posted.",
    );
    if (ok) {
      setReturnItem("");
      setReturnQty("");
      setReturnReason("");
    }
  }

  return (
    <SectionCard
      title="Warehouse"
      description="Bins, put-away from a goods receipt, physical stock counts and returns to the supplier. iTrade keeps the stock ledger; this screen keeps the physical record of each bin."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void bins.reload();
            void receipts.reload();
            void putaway.reload();
            void counts.reload();
            void returns.reload();
            void stock.reload();
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Refresh
        </Button>
      }
    >
      <ErpGate
        status={status}
        error={error}
        busy={busy}
        needs={OPS_TABLES}
        onMigrate={migrate}
        migrating={migrating}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Bins" value={formatNumber(bins.data?.rows.length ?? 0)} />
          <StatCard
            label="Waiting for a bin"
            value={formatNumber(waiting)}
            note={`${formatNumber(openReceipts.length)} receipt(s) not fully placed`}
          />
          <StatCard
            label="Counts"
            value={formatNumber(counts.data?.rows.length ?? 0)}
            note={`${formatNumber(varianceLines)} line(s) with a variance`}
          />
          <StatCard
            label="Returns"
            value={formatNumber(returns.data?.rows.length ?? 0)}
          />
        </div>

        <Tabs defaultValue="putaway">
          <TabsList>
            <TabsTrigger value="putaway">Put-away</TabsTrigger>
            <TabsTrigger value="bins">Bins</TabsTrigger>
            <TabsTrigger value="counts">Stock counts</TabsTrigger>
            <TabsTrigger value="returns">Returns</TabsTrigger>
          </TabsList>

          <TabsContent value="putaway" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Goods receipt" className="min-w-56 flex-1">
                <select
                  aria-label="Goods receipt"
                  value={grnId}
                  onChange={(event) => {
                    setGrnId(event.target.value);
                    setPutLine("");
                  }}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a receipt</option>
                  {openReceipts.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.grn_number} · {row.branch_code} ·{" "}
                      {formatNumber(Number(row.received_qty) - Number(row.placed_qty))} left
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Item" className="min-w-44">
                <select
                  aria-label="Item to place"
                  value={putLine}
                  onChange={(event) => setPutLine(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose an item</option>
                  {openLines.map((line) => (
                    <option key={line.grn_line_id} value={line.grn_line_id}>
                      {line.item_key} ·{" "}
                      {formatNumber(Number(line.qty_received) - Number(line.placed))} left
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Bin" className="min-w-44">
                <select
                  aria-label="Bin"
                  value={binId}
                  onChange={(event) => setBinId(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a bin</option>
                  {(bins.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.branch_code} / {row.code} ({row.kind})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Quantity">
                <Input
                  value={putQty}
                  inputMode="decimal"
                  onChange={(event) => setPutQty(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Button size="sm" onClick={putAway} disabled={saving || openReceipts.length === 0}>
                {saving ? <Loader2 className="animate-spin" /> : <PackageCheck />}
                Place stock
              </Button>
            </div>
            {openReceipts.length === 0 ? (
              <Notice tone="info" title="No receipt is waiting">
                Approve a purchase order and receive goods on the Procurement screen first.
              </Notice>
            ) : null}
            <DataTable
              rows={(putaway.data?.rows ?? []) as unknown as Row[]}
              empty="No stock has been placed in a bin yet."
              columns={[
                { key: "created_at", label: "When" },
                { key: "grn_number", label: "Receipt" },
                { key: "bin_code", label: "Bin" },
                { key: "item_key", label: "Item" },
                { key: "qty", label: "Qty", numeric: true, render: (row) => formatNumber(row.qty) },
              ]}
            />
            <DataTable
              rows={(stock.data?.rows ?? []) as unknown as Row[]}
              empty="No bin holds stock yet."
              columns={[
                { key: "branch_code", label: "Branch" },
                { key: "bin_code", label: "Bin" },
                { key: "item_key", label: "Item" },
                { key: "qty", label: "On the bin record", numeric: true, render: (row) => formatNumber(row.qty) },
              ]}
            />
          </TabsContent>

          <TabsContent value="bins" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Branch">
                <Input
                  value={binBranch}
                  onChange={(event) => setBinBranch(event.target.value.toUpperCase())}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Code">
                <Input
                  value={binCode}
                  onChange={(event) => setBinCode(event.target.value)}
                  placeholder="A-01-3"
                  className="h-8 w-32 text-xs"
                />
              </Field>
              <Field label="Kind">
                <select
                  aria-label="Bin kind"
                  value={binKind}
                  onChange={(event) => setBinKind(event.target.value)}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  {BIN_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </Field>
              <Button size="sm" onClick={saveBin} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Save bin
              </Button>
            </div>
            <DataTable
              rows={(bins.data?.rows ?? []) as unknown as Row[]}
              empty="No bin yet. Save the first bin above."
              columns={[
                { key: "branch_code", label: "Branch" },
                { key: "code", label: "Code" },
                { key: "kind", label: "Kind" },
                {
                  key: "putaway_qty",
                  label: "Placed quantity",
                  numeric: true,
                  render: (row) => formatNumber(row.putaway_qty),
                },
              ]}
            />
          </TabsContent>

          <TabsContent value="counts" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Bin" className="min-w-44">
                <select
                  aria-label="Count bin"
                  value={countBin}
                  onChange={(event) => setCountBin(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a bin</option>
                  {(bins.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.branch_code} / {row.code}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Item" className="min-w-40">
                <Input
                  value={countItem}
                  onChange={(event) => setCountItem(event.target.value)}
                  placeholder="Item key or barcode"
                  className="h-8 w-48 text-xs"
                />
              </Field>
              <Field label="Counted">
                <Input
                  value={countQty}
                  inputMode="decimal"
                  onChange={(event) => setCountQty(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveCount} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Boxes />}
                Post count
              </Button>
            </div>
            <DataTable
              rows={(counts.data?.rows ?? []) as unknown as Row[]}
              empty="No stock count yet."
              columns={[
                { key: "count_number", label: "Count" },
                { key: "branch_code", label: "Branch" },
                { key: "bin_code", label: "Bin" },
                { key: "line_count", label: "Lines", numeric: true },
                { key: "variance_lines", label: "Variance lines", numeric: true },
                {
                  key: "variance_qty",
                  label: "Variance qty",
                  numeric: true,
                  render: (row) => formatNumber(row.variance_qty),
                },
              ]}
            />
            <Notice tone="info" title="What a count compares">
              The expected quantity is the sum placed in this bin from goods receipts. The variance
              is counted minus expected. iTrade is still the stock ledger; a count is not posted
              into iTrade from this screen.
            </Notice>
          </TabsContent>

          <TabsContent value="returns" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Receipt" className="min-w-56">
                <select
                  aria-label="Return receipt"
                  value={returnGrn}
                  onChange={(event) => setReturnGrn(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a receipt</option>
                  {(receipts.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.grn_number} · {row.supplier_name ?? row.branch_code}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Item">
                <Input
                  value={returnItem}
                  onChange={(event) => setReturnItem(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Field label="Quantity">
                <Input
                  value={returnQty}
                  inputMode="decimal"
                  onChange={(event) => setReturnQty(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Field label="Reason" className="min-w-40">
                <Input
                  value={returnReason}
                  onChange={(event) => setReturnReason(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveReturn} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Undo2 />}
                Return to supplier
              </Button>
            </div>
            <DataTable
              rows={(returns.data?.rows ?? []) as unknown as Row[]}
              empty="No return to a supplier yet."
              columns={[
                { key: "return_number", label: "Return" },
                { key: "supplier_name", label: "Supplier" },
                { key: "grn_number", label: "Receipt" },
                { key: "returned_at", label: "Date" },
                { key: "qty", label: "Qty", numeric: true, render: (row) => formatNumber(row.qty) },
                { key: "value", label: "Value", numeric: true, render: (row) => formatNumber(row.value) },
              ]}
            />
            <Notice tone="info" title="The posting">
              A return reverses the receipt: it debits Stock in transit and credits Goods received
              for the receipt cost. The quantity cannot pass the received quantity of the receipt.
            </Notice>
          </TabsContent>
        </Tabs>
      </ErpGate>
    </SectionCard>
  );
}
