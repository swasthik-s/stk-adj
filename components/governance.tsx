"use client";

import { useRef } from "react";
import { Download, RotateCcw, ShieldCheck, Upload } from "lucide-react";
import { toast } from "sonner";

import { formatDateTime } from "@/components/catalogue-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { downloadCsv } from "@/lib/catalogue/csv";
import {
  clearCatalogue,
  exportSnapshot,
  restoreSnapshot,
  setRole,
  setSettings,
  useCatalogueStore,
} from "@/lib/catalogue/store";
import { CAN_APPROVE } from "@/lib/catalogue/types";
import type { UserRole } from "@/lib/catalogue/types";
import { saveBlob } from "@/lib/api";

const ROLES: UserRole[] = ["Administrator", "Management", "Pricing Manager", "Purchasing Staff", "Inventory Staff", "Viewer"];

export default function GovernanceWorkspace() {
  const store = useCatalogueStore();
  const settings = store.settings;
  const fileInput = useRef<HTMLInputElement>(null);
  const canApprove = CAN_APPROVE[store.role];

  function backup() {
    saveBlob(new Blob([exportSnapshot()], { type: "application/json" }), "stk-adj-workspace.json");
    toast.success("Workspace backup saved.");
  }

  async function restore(file: File | null) {
    if (!file) return;
    const text = await file.text();
    if (restoreSnapshot(text)) toast.success("Workspace restored.");
    else toast.error("That file is not a workspace backup.");
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Items" value={store.items.length.toLocaleString()} note={store.sourceName || "No import yet"} />
        <StatCard label="Approval requests" value={store.approvals.length.toLocaleString()} note={`${store.approvals.filter((entry) => entry.status === "Pending").length} pending`} />
        <StatCard label="Audit events" value={store.audit.length.toLocaleString()} note="Kept on this computer" />
        <StatCard label="Role" value={store.role} note={canApprove ? "Can approve changes" : "Can request only"} />
      </div>

      <SectionCard
        title="Role and approval rights"
        description="The role decides who can approve a price change, merge, stock correction or purchase order. Switch it to test the approval flow."
      >
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Current role">
            <Select value={store.role} onValueChange={(value) => setRole(value as UserRole)}>
              <SelectTrigger className="h-9 w-60">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((role) => (
                  <SelectItem key={role} value={role}>
                    {role}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Badge variant={canApprove ? "default" : "secondary"}>{canApprove ? "Approver" : "Requester"}</Badge>
        </div>
        <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
          {ROLES.map((role) => (
            <div key={role} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <span>{role}</span>
              <span className={CAN_APPROVE[role] ? "text-success" : ""}>{CAN_APPROVE[role] ? "approve" : "request"}</span>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard
        title="Analysis thresholds"
        description="These values drive the Risk Analyser, Reports, Repricer guardrails and Order Creator defaults."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Low margin warning (%)" hint="Pricing risk under this GP">
            <Input
              className="h-9"
              inputMode="decimal"
              value={settings.lowMarginPct}
              onChange={(event) => setSettings({ lowMarginPct: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="Expiry warning (days)" hint="Near-expiry risk window">
            <Input
              className="h-9"
              inputMode="numeric"
              value={settings.expiryWarningDays}
              onChange={(event) => setSettings({ expiryWarningDays: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="Low cover (days)" hint="Stock that runs out before delivery">
            <Input
              className="h-9"
              inputMode="numeric"
              value={settings.lowCoverDays}
              onChange={(event) => setSettings({ lowCoverDays: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="Supplier lead time (days)">
            <Input
              className="h-9"
              inputMode="numeric"
              value={settings.leadTimeDays}
              onChange={(event) => setSettings({ leadTimeDays: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="Safety stock (days)">
            <Input
              className="h-9"
              inputMode="numeric"
              value={settings.safetyDays}
              onChange={(event) => setSettings({ safetyDays: Number(event.target.value) || 0 })}
            />
          </Field>
          <Field label="Extra cover (days)">
            <Input
              className="h-9"
              inputMode="numeric"
              value={settings.coverDays}
              onChange={(event) => setSettings({ coverDays: Number(event.target.value) || 0 })}
            />
          </Field>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="require-image" checked={settings.requireImage} onCheckedChange={(checked) => setSettings({ requireImage: checked })} />
          <Label htmlFor="require-image" className="text-sm">
            Treat a missing product image as something that needs attention
          </Label>
        </div>
      </SectionCard>

      <SectionCard
        title="Workspace data"
        description="Items, rules, approvals and the audit trail live in this browser profile and stay on this machine. Nothing is uploaded."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={backup} disabled={store.items.length === 0}>
              <Download />
              Backup JSON
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(event) => void restore(event.target.files?.[0] ?? null)}
            />
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
              <Upload />
              Restore
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={store.audit.length === 0}
              onClick={() =>
                downloadCsv(
                  "stk-adj-audit-trail.csv",
                  ["Time", "Role", "Module", "Action", "Item", "Previous", "New", "Reason", "Approval"],
                  store.audit.map((entry) => [
                    entry.timestamp,
                    entry.userRole,
                    entry.module,
                    entry.action,
                    entry.itemName,
                    entry.previousValue ?? "",
                    entry.newValue ?? "",
                    entry.reason ?? "",
                    entry.approvalStatus ?? "",
                  ]),
                )
              }
            >
              <Download />
              Audit CSV
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={store.items.length === 0}
              onClick={() => {
                clearCatalogue();
                toast.success("Workspace cleared.");
              }}
            >
              <RotateCcw />
              Clear workspace
            </Button>
          </>
        }
      >
        <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
          <div className="rounded-md border border-border px-3 py-2">
            Source: {store.sourceName || "manual entries"}
          </div>
          <div className="rounded-md border border-border px-3 py-2">
            Imported: {store.importedAt ? formatDateTime(store.importedAt) : "—"}
          </div>
          <div className="rounded-md border border-border px-3 py-2">
            Price rules: {store.rules.length}
          </div>
          <div className="rounded-md border border-border px-3 py-2">
            Audit limit: newest 600 events are kept
          </div>
        </div>
        {store.items.length > 50000 ? (
          <Notice tone="warning" title="Large workspace">
            More than 50,000 items are loaded. A browser profile can run out of storage; keep a JSON backup.
          </Notice>
        ) : null}
      </SectionCard>

      <SectionCard title="Latest audit events" description="The same trail that Approvals shows, newest first.">
        {store.audit.length === 0 ? (
          <p className="text-sm text-muted-foreground">No events yet.</p>
        ) : (
          <div className="space-y-2">
            {store.audit.slice(0, 10).map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-xs">
                <ShieldCheck className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">{formatDateTime(entry.timestamp)}</span>
                <span className="font-medium">{entry.action}</span>
                <span className="truncate text-muted-foreground">{entry.itemName}</span>
                <Badge variant="secondary" className="ml-auto">
                  {entry.userRole}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
