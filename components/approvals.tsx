"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Download, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Pager, StatusBadge, formatDateTime, openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { decideApproval, useCatalogueStore } from "@/lib/catalogue/store";
import { CAN_APPROVE } from "@/lib/catalogue/types";
import type { ApprovalRequest } from "@/lib/catalogue/types";

function describe(request: ApprovalRequest): string {
  const payload = request.payload;
  switch (payload.kind) {
    case "price_update":
      return payload.updates.map((entry) => `→ ${entry.newPrice.toFixed(2)}`).slice(0, 4).join(", ") + (payload.updates.length > 4 ? ` … +${payload.updates.length - 4}` : "");
    case "merge":
      return "Keep one record, fold the other barcodes and stock into it";
    case "delete_item":
      return "Remove the item from the workspace";
    case "bundle_break":
      return `Break ${payload.bundlesToBreak} outer(s) into PCS stock`;
    case "stock_fix":
      return `Set stock to ${payload.newStock}`;
    case "po_submit":
      return `${payload.lines.length} lines · ${payload.totalUnits} units · ${payload.totalCost.toFixed(2)}`;
    case "promo_activate":
      return `${payload.itemCount} items in ${payload.campaignName}`;
    default:
      return "—";
  }
}

export default function ApprovalsWorkspace() {
  const store = useCatalogueStore();
  const [status, setStatus] = useState("Pending");
  const canApprove = CAN_APPROVE[store.role];

  const counts = useMemo(
    () => ({
      Pending: store.approvals.filter((entry) => entry.status === "Pending").length,
      Approved: store.approvals.filter((entry) => entry.status === "Approved").length,
      Rejected: store.approvals.filter((entry) => entry.status === "Rejected").length,
    }),
    [store.approvals],
  );

  const filtered = useMemo(
    () => (status === "All" ? store.approvals : store.approvals.filter((entry) => entry.status === status)),
    [store.approvals, status],
  );

  const queue = usePaged(filtered, 25);
  const audit = usePaged(store.audit, 30);

  function decide(id: string, decision: "Approved" | "Rejected") {
    const ok = decideApproval(id, decision, store.role);
    if (!ok) {
      toast.error("This role cannot approve changes.");
      return;
    }
    toast.success(decision === "Approved" ? "Approved and applied to the workspace." : "Request rejected.");
  }

  function exportAudit() {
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
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Pending" value={counts.Pending.toLocaleString()} note="Waiting for a decision" />
        <StatCard label="Approved" value={counts.Approved.toLocaleString()} note="Applied to the workspace" />
        <StatCard label="Rejected" value={counts.Rejected.toLocaleString()} note="Kept for the record" />
      </div>

      <SectionCard
        title="Approval queue"
        description="Price changes, merges, stock corrections, bundle breaks, purchase orders and promotions wait here. Only an approver role can apply them."
        actions={
          <>
            <Badge variant={canApprove ? "default" : "secondary"}>
              {store.role} · {canApprove ? "can approve" : "read and request"}
            </Badge>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-8 w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["Pending", "Approved", "Rejected", "All"].map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      >
        {filtered.length === 0 ? (
          <EmptyState>
            Nothing in this view. Send a price sheet, merge, bundle break, stock fix, PO or promotion from its module.
            <span className="mt-2 block">
              <Button size="sm" variant="outline" onClick={() => openModule("repricer")}>
                Open Repricer
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <ScrollArea className="rounded-lg border border-border">
              <Table className="min-w-[1000px]">
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Item / scope</TableHead>
                    <TableHead>Change</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-44">Decision</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {queue.paged.map((request) => (
                    <TableRow key={request.id}>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{formatDateTime(request.timestamp)}</TableCell>
                      <TableCell className="text-xs font-medium">{request.actionType}</TableCell>
                      <TableCell className="max-w-[220px] text-xs">{request.itemName}</TableCell>
                      <TableCell className="max-w-[220px] text-xs text-muted-foreground">{describe(request)}</TableCell>
                      <TableCell className="max-w-[220px] text-xs text-muted-foreground">
                        {request.reason}
                        <span className="block text-[11px]">by {request.requestedBy}</span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={request.status} />
                      </TableCell>
                      <TableCell>
                        {request.status === "Pending" ? (
                          <div className="flex items-center gap-1.5">
                            <Button size="xs" disabled={!canApprove} onClick={() => decide(request.id, "Approved")}>
                              <CheckCircle2 />
                              Approve
                            </Button>
                            <Button size="xs" variant="ghost" disabled={!canApprove} onClick={() => decide(request.id, "Rejected")}>
                              <XCircle />
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Finalised</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
            <Pager page={queue.page} pageCount={queue.pageCount} total={queue.total} onPage={queue.setPage} />
          </>
        )}
      </SectionCard>

      <SectionCard
        title="Audit trail"
        description="Every change keeps the previous value, the new value, the role, the time, the reason and its approval status."
        actions={
          <Button variant="outline" size="sm" onClick={exportAudit} disabled={store.audit.length === 0}>
            <Download />
            Export audit
          </Button>
        }
      >
        {store.audit.length === 0 ? (
          <EmptyState>No audit events yet.</EmptyState>
        ) : (
          <>
            <ScrollArea className="rounded-lg border border-border">
              <Table className="min-w-[900px]">
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Module</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Detail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {audit.paged.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{formatDateTime(entry.timestamp)}</TableCell>
                      <TableCell className="text-xs">{entry.userRole}</TableCell>
                      <TableCell className="text-xs">{entry.module}</TableCell>
                      <TableCell className="text-xs font-medium">{entry.action}</TableCell>
                      <TableCell className="max-w-[200px] truncate text-xs">{entry.itemName}</TableCell>
                      <TableCell className="max-w-[320px] text-xs text-muted-foreground">
                        {entry.previousValue && entry.newValue ? `${entry.previousValue} → ${entry.newValue}` : entry.reason ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
            <Pager page={audit.page} pageCount={audit.pageCount} total={audit.total} onPage={audit.setPage} />
          </>
        )}
      </SectionCard>
    </div>
  );
}
