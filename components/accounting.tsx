"use client";

import { useMemo, useState } from "react";
import { Landmark, Loader2, Lock, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { ACCOUNT_KINDS, OPS_TABLES, currentPeriod } from "@/lib/ops";
import type { Account, Period } from "@/lib/ops";
import type { Row } from "@/lib/intel";

export default function AccountingWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const accounts = useIntel<{ rows: Account[]; total: number }>(
    ready ? "/api/ops/accounts" : null,
  );
  const periods = useIntel<{ rows: Period[]; locked: string[]; total: number }>(
    ready ? "/api/ops/periods" : null,
  );

  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("expense");
  const [period, setPeriod] = useState(currentPeriod());

  const imbalance = useMemo(
    () => (accounts.data?.rows ?? []).reduce((total, row) => total + Number(row.balance ?? 0), 0),
    [accounts.data],
  );

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([accounts.reload(), periods.reload()]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveAccount() {
    if (!code.trim() || !name.trim()) {
      toast.error("Enter the account code and name.");
      return;
    }
    const ok = await run(
      () => erpSend("/api/ops/accounts", { code, name, kind }),
      "Account added to the chart.",
    );
    if (ok) {
      setCode("");
      setName("");
    }
  }

  async function lockPeriod() {
    if (!period) {
      toast.error("Choose the month to lock.");
      return;
    }
    await run(
      () => erpSend("/api/ops/periods", { period, status: "locked" }),
      `Period ${period} is locked.`,
    );
  }

  return (
    <SectionCard
      title="Accounting control"
      description="The chart of accounts that governs every posting, and the period lock that stops a late entry. A locked period cannot be reopened from this screen."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void accounts.reload();
            void periods.reload();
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
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Accounts" value={String(accounts.data?.rows.length ?? 0)} />
          <StatCard label="Locked periods" value={String(periods.data?.locked.length ?? 0)} />
          <StatCard
            label="Chart balance"
            value={formatCurrency(imbalance)}
            note="Debit minus credit over every account; zero means the ledger balances"
          />
        </div>

        <Tabs defaultValue="chart">
          <TabsList>
            <TabsTrigger value="chart">Chart of accounts</TabsTrigger>
            <TabsTrigger value="periods">Periods</TabsTrigger>
          </TabsList>

          <TabsContent value="chart" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Code">
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="6100"
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Field label="Name" className="min-w-52 flex-1">
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Rent"
                  className="h-8 w-full text-xs"
                />
              </Field>
              <Field label="Kind">
                <select
                  aria-label="Account kind"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  {ACCOUNT_KINDS.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </Field>
              <Button size="sm" onClick={saveAccount} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Add account
              </Button>
            </div>
            <DataTable
              rows={(accounts.data?.rows ?? []) as unknown as Row[]}
              empty="The chart is empty."
              columns={[
                { key: "code", label: "Code" },
                { key: "name", label: "Account" },
                { key: "kind", label: "Kind" },
                { key: "debit", label: "Debit", numeric: true, render: (row) => formatCurrency(row.debit) },
                { key: "credit", label: "Credit", numeric: true, render: (row) => formatCurrency(row.credit) },
                { key: "balance", label: "Balance", numeric: true, render: (row) => formatCurrency(row.balance) },
              ]}
            />
            <Notice tone="info" title="Where the chart is used">
              A posting to an account outside this chart is refused. The factory accounts cover the
              receipt, invoice, payment, return and depreciation postings; add a custom account here
              before you post to it.
            </Notice>
          </TabsContent>

          <TabsContent value="periods" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Month">
                <Input
                  type="month"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Button size="sm" onClick={lockPeriod} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Lock />}
                Lock period
              </Button>
            </div>
            <DataTable
              rows={(periods.data?.rows ?? []) as unknown as Row[]}
              empty="No period is locked. Every posting date is open."
              columns={[
                { key: "period", label: "Period" },
                {
                  key: "status",
                  label: "Status",
                  render: (row) => (
                    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                      {String(row.status ?? "")}
                    </Badge>
                  ),
                },
                { key: "locked_at", label: "Locked at" },
                { key: "locked_by", label: "By" },
              ]}
            />
            <Notice tone="info" title="What a lock does">
              A stock return, supplier invoice, payment or depreciation run dated inside a locked
              month is refused. A correction is a new document in an open period.
            </Notice>
          </TabsContent>
        </Tabs>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Landmark className="size-4" />
          The ledger and the chart are read from Supabase. Change the chart here, not in SQL.
        </div>
      </ErpGate>
    </SectionCard>
  );
}
