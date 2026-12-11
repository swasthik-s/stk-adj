"use client";

import { useMemo, useState } from "react";
import { Calculator, Loader2, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { OPS_TABLES, currentPeriod } from "@/lib/ops";
import type { Asset, DepreciationRow } from "@/lib/ops";
import type { Row } from "@/lib/intel";

export default function AssetsWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const assets = useIntel<{ rows: Asset[]; total: number }>(ready ? "/api/ops/assets" : null);
  const history = useIntel<{ rows: DepreciationRow[]; total: number }>(
    ready ? "/api/ops/depreciation" : null,
  );

  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("OUT-001");
  const [acquired, setAcquired] = useState("");
  const [cost, setCost] = useState("");
  const [salvage, setSalvage] = useState("0");
  const [life, setLife] = useState("60");
  const [period, setPeriod] = useState(currentPeriod());

  const totals = useMemo(() => {
    const rows = assets.data?.rows ?? [];
    const atCost = rows.reduce((total, row) => total + Number(row.cost ?? 0), 0);
    const posted = rows.reduce((total, row) => total + Number(row.depreciated ?? 0), 0);
    return { atCost, posted, book: atCost - posted, count: rows.length };
  }, [assets.data]);

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([assets.reload(), history.reload()]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveAsset() {
    if (!code.trim() || !name.trim()) {
      toast.error("Enter the asset code and name.");
      return;
    }
    const value = Number(cost);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter the cost of the asset.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/assets", {
          asset_code: code.trim(),
          name: name.trim(),
          branch_code: branch.trim().toUpperCase(),
          acquired_on: acquired || undefined,
          cost: value,
          salvage: Number(salvage) || 0,
          life_months: Number(life) || 60,
        }),
      "Asset saved.",
    );
    if (ok) {
      setCode("");
      setName("");
      setAcquired("");
      setCost("");
      setSalvage("0");
    }
  }

  async function depreciate() {
    if (!period) {
      toast.error("Choose the month to post.");
      return;
    }
    await run(
      () => erpSend("/api/ops/assets/depreciate", { period }),
      `Depreciation posted for ${period}.`,
    );
  }

  return (
    <SectionCard
      title="Assets"
      description="Fixed assets and straight-line depreciation. Each month is posted once, to the ledger, and can never be posted twice."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void assets.reload();
            void history.reload();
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
          <StatCard label="Assets" value={formatNumber(totals.count)} />
          <StatCard label="At cost" value={formatCurrency(totals.atCost)} />
          <StatCard label="Depreciated" value={formatCurrency(totals.posted)} />
          <StatCard label="Book value" value={formatCurrency(totals.book)} />
        </div>

        <Tabs defaultValue="register">
          <TabsList>
            <TabsTrigger value="register">Register</TabsTrigger>
            <TabsTrigger value="run">Depreciation</TabsTrigger>
          </TabsList>

          <TabsContent value="register" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Code">
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="CH-1"
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Field label="Name" className="min-w-40">
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="h-8 w-full text-xs"
                />
              </Field>
              <Field label="Branch">
                <Input
                  value={branch}
                  onChange={(event) => setBranch(event.target.value.toUpperCase())}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Acquired on">
                <Input
                  type="date"
                  value={acquired}
                  onChange={(event) => setAcquired(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Field label="Cost">
                <Input
                  value={cost}
                  inputMode="decimal"
                  onChange={(event) => setCost(event.target.value)}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Salvage">
                <Input
                  value={salvage}
                  inputMode="decimal"
                  onChange={(event) => setSalvage(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Field label="Life (months)">
                <Input
                  value={life}
                  inputMode="numeric"
                  onChange={(event) => setLife(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveAsset} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Save asset
              </Button>
            </div>
            <DataTable
              rows={(assets.data?.rows ?? []) as unknown as Row[]}
              empty="No asset yet."
              columns={[
                { key: "asset_code", label: "Code" },
                { key: "name", label: "Name" },
                { key: "branch_code", label: "Branch" },
                { key: "acquired_on", label: "Acquired" },
                { key: "cost", label: "Cost", numeric: true, render: (row) => formatCurrency(row.cost) },
                { key: "salvage", label: "Salvage", numeric: true, render: (row) => formatCurrency(row.salvage) },
                { key: "life_months", label: "Life (months)", numeric: true },
                { key: "depreciated", label: "Depreciated", numeric: true, render: (row) => formatCurrency(row.depreciated) },
              ]}
            />
            <Notice tone="info" title="Straight line">
              Each month posts (cost − salvage) ÷ life. The asset is never depreciated below its
              salvage value, and an asset is not depreciated for a month before it arrives.
            </Notice>
          </TabsContent>

          <TabsContent value="run" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Month">
                <Input
                  type="month"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Button size="sm" onClick={depreciate} disabled={saving || totals.count === 0}>
                {saving ? <Loader2 className="animate-spin" /> : <Calculator />}
                Post depreciation
              </Button>
            </div>
            <DataTable
              rows={(history.data?.rows ?? []) as unknown as Row[]}
              empty="No depreciation has been posted yet."
              columns={[
                { key: "period", label: "Period" },
                { key: "asset_code", label: "Asset" },
                { key: "name", label: "Name" },
                { key: "amount", label: "Amount", numeric: true, render: (row) => formatCurrency(row.amount) },
                { key: "posted_at", label: "Posted at" },
              ]}
            />
            <Notice tone="info" title="Posting">
              Debit Depreciation expense and credit Accumulated depreciation for each asset. A
              locked period is refused, and a second run for the same month posts nothing.
            </Notice>
          </TabsContent>
        </Tabs>
      </ErpGate>
    </SectionCard>
  );
}
