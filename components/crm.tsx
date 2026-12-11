"use client";

import { useState } from "react";
import { Loader2, MessageSquare, RefreshCw, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { CRM_KINDS, OPS_TABLES } from "@/lib/ops";
import type { CrmActivity, Customer } from "@/lib/ops";
import type { Row } from "@/lib/intel";

export default function CrmWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const customers = useIntel<{ rows: Customer[]; total: number }>(
    ready ? "/api/ops/customers" : null,
  );
  const activities = useIntel<{ rows: CrmActivity[]; total: number }>(
    ready ? "/api/ops/activities" : null,
  );

  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("OUT-001");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState("0");

  const [customerId, setCustomerId] = useState("");
  const [kind, setKind] = useState("note");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([customers.reload(), activities.reload()]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveCustomer() {
    if (!name.trim()) {
      toast.error("Enter the customer name.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/customers", {
          code: code.trim() || undefined,
          name: name.trim(),
          branch_code: branch.trim().toUpperCase(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          terms_days: Number(terms) || 0,
        }),
      "Customer saved.",
    );
    if (ok) {
      setCode("");
      setName("");
      setPhone("");
      setEmail("");
    }
  }

  async function logActivity() {
    if (!customerId || !subject.trim()) {
      toast.error("Choose a customer and write a subject.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/activities", {
          customer_id: customerId,
          kind,
          subject: subject.trim(),
          body: body.trim() || undefined,
        }),
      "Activity saved.",
    );
    if (ok) {
      setSubject("");
      setBody("");
    }
  }

  return (
    <SectionCard
      title="Customers"
      description="Customer records and every contact note, call, visit or complaint. A note is never edited: a later note tells the rest of the story."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void customers.reload();
            void activities.reload();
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
          <StatCard label="Customers" value={formatNumber(customers.data?.rows.length ?? 0)} />
          <StatCard label="Activities" value={formatNumber(activities.data?.rows.length ?? 0)} />
          <StatCard
            label="Open complaints"
            value={formatNumber(
              (activities.data?.rows ?? []).filter((row) => row.kind === "complaint").length,
            )}
            note="Every complaint note ever written, from this node"
          />
        </div>

        <Tabs defaultValue="customers">
          <TabsList>
            <TabsTrigger value="customers">Customers</TabsTrigger>
            <TabsTrigger value="activities">Activity</TabsTrigger>
          </TabsList>

          <TabsContent value="customers" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Code">
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  placeholder="Auto"
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Name" className="min-w-44">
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
              <Field label="Phone">
                <Input
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  className="h-8 w-32 text-xs"
                />
              </Field>
              <Field label="Email">
                <Input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Field label="Terms (days)">
                <Input
                  value={terms}
                  inputMode="numeric"
                  onChange={(event) => setTerms(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveCustomer} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <UserPlus />}
                Save customer
              </Button>
            </div>
            <DataTable
              rows={(customers.data?.rows ?? []) as unknown as Row[]}
              empty="No customer yet."
              columns={[
                { key: "code", label: "Code" },
                { key: "name", label: "Name" },
                { key: "branch_code", label: "Branch" },
                { key: "phone", label: "Phone" },
                { key: "email", label: "Email" },
                { key: "terms_days", label: "Terms", numeric: true },
              ]}
            />
          </TabsContent>

          <TabsContent value="activities" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Customer" className="min-w-48">
                <select
                  aria-label="Customer"
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose a customer</option>
                  {(customers.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {row.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Kind">
                <select
                  aria-label="Activity kind"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  {CRM_KINDS.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Subject" className="min-w-44 flex-1">
                <Input
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  className="h-8 w-full text-xs"
                />
              </Field>
              <Field label="Detail" className="min-w-52 flex-1">
                <Input
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  className="h-8 w-full text-xs"
                />
              </Field>
              <Button size="sm" onClick={logActivity} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <MessageSquare />}
                Save activity
              </Button>
            </div>
            {(customers.data?.rows.length ?? 0) === 0 ? (
              <Notice tone="info" title="Save a customer first">
                An activity always belongs to one customer record.
              </Notice>
            ) : null}
            <DataTable
              rows={(activities.data?.rows ?? []) as unknown as Row[]}
              empty="No activity yet."
              columns={[
                { key: "at", label: "When" },
                { key: "customer_name", label: "Customer" },
                { key: "kind", label: "Kind" },
                { key: "subject", label: "Subject" },
                { key: "body", label: "Detail" },
                { key: "actor", label: "By" },
              ]}
            />
            <Notice tone="info" title="Ownership">
              The activity log is part of the node that wrote it. A head-office reader sees it only
              after this node replicates the event.
            </Notice>
          </TabsContent>
        </Tabs>
      </ErpGate>
    </SectionCard>
  );
}
