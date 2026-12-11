"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Loader2, RefreshCw, TriangleAlert } from "lucide-react";

import { DataTable, useIntel } from "@/components/intel-shared";
import { Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { errorMessage, formatNumber, getJson } from "@/lib/api";
import type { MeshStatus } from "@/lib/mesh";
import type { Row } from "@/lib/intel";

function hoursSince(value: string | null): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return null;
  return (Date.now() - time) / 3_600_000;
}

export default function HeadOfficeWorkspace() {
  const [status, setStatus] = useState<MeshStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const next = await getJson<MeshStatus>("/api/mesh/status");
      setStatus(next);
      setError(null);
      setOrigin((current) => current || next.freshness[0]?.origin_node || "");
    } catch (failure) {
      setStatus(null);
      setError(errorMessage(failure, "This PC did not answer as a node."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const events = useIntel<{ items: Row[]; total: number }>(
    origin ? `/api/mesh/events?origin=${encodeURIComponent(origin)}&limit=300` : null,
  );

  const origins = useMemo(() => status?.freshness ?? [], [status]);
  const stale = useMemo(
    () =>
      origins.filter((row) => {
        const age = hoursSince(row.last_received);
        return age === null || age > 24;
      }),
    [origins],
  );

  const eventRows = useMemo(
    () =>
      (events.data?.items ?? []).map((row, index) => ({
        ...row,
        id: String(row.event_id ?? index),
        preview:
          typeof row.payload === "string"
            ? row.payload.slice(0, 160)
            : JSON.stringify(row.payload ?? {}).slice(0, 160),
      })),
    [events.data],
  );

  if (error) {
    return (
      <SectionCard
        title="Head office console"
        description="Replicated outlet transactions, read from this node."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Check again
          </Button>
        }
      >
        <Notice tone="error" title="This PC is not a mesh node">
          {error}
        </Notice>
        <p className="text-xs text-muted-foreground">
          A head-office console needs a node identity. Set STOX_NODE_ID, STOX_NODE_KIND=head-office,
          STOX_NODE_DATABASE and STOX_MESH_KEY, then restart the local service. Read the Node &amp; sync
          screen for the exact missing keys.
        </p>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Head office console"
        description="Choose an outlet and read only the documents that outlet replicated to this node. Head office is a peer, not a gateway: every outlet keeps its own database and keeps working when this screen is closed."
        actions={
          <>
            <select
              aria-label="Origin outlet"
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
              className="h-8 min-w-48 rounded-md border border-input bg-transparent px-2 text-xs"
            >
              <option value="">All outlets</option>
              {origins.map((row) => (
                <option key={row.origin_node} value={row.origin_node}>
                  {row.origin_node} · {formatNumber(row.events)} event(s)
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void load();
                void events.reload();
              }}
              disabled={busy}
            >
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
          </>
        }
      >
        {!status ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Reading the node database…
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Outlets replicated"
                value={formatNumber(origins.length)}
                icon={Building2}
                note={status.node ? `Head office: ${status.node.name}` : undefined}
              />
              <StatCard label="Events in this view" value={formatNumber(events.data?.total ?? 0)} />
              <StatCard label="Pending delivery" value={formatNumber(status.pending)} />
              <StatCard
                label="Conflicts"
                value={formatNumber(status.conflicts.length)}
                icon={status.conflicts.length ? TriangleAlert : undefined}
                note={status.conflicts.length ? "Needs a decision, never merged" : "None reported"}
              />
            </div>

            {origins.length === 0 ? (
              <Notice tone="warning" title="No replicated outlet data">
                This node has no event from any outlet yet. Add the head office as a peer on each outlet,
                then send pending events on that outlet. Events never reach this screen until the outlet
                has committed them locally.
              </Notice>
            ) : null}

            {stale.length > 0 ? (
              <Notice tone="warning" title="Some outlets are late">
                No receipt in the last 24 hours from {stale.map((row) => row.origin_node).join(", ")}.
                Use Node &amp; sync on the outlet to recover the missing events. A late outlet is not an
                error in the numbers below.
              </Notice>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Data freshness per outlet</p>
              <DataTable
                rows={origins as unknown as Row[]}
                empty="No outlet has replicated an event."
                columns={[
                  { key: "origin_node", label: "Outlet" },
                  { key: "events", label: "Events", numeric: true },
                  { key: "last_event", label: "Last event" },
                  {
                    key: "last_received",
                    label: "Last received",
                    render: (row) => {
                      const age = hoursSince(row.last_received ? String(row.last_received) : null);
                      const late = age === null || age > 24;
                      return (
                        <span className="flex items-center gap-2">
                          {String(row.last_received ?? "—")}
                          {late ? (
                            <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                              late
                            </Badge>
                          ) : null}
                        </span>
                      );
                    },
                  },
                ]}
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Replicated documents{origin ? ` from ${origin}` : " from every outlet"}
              </p>
              <DataTable
                rows={eventRows as unknown as Row[]}
                empty="No event matches this outlet."
                columns={[
                  { key: "occurred_at", label: "Occurred", className: "whitespace-nowrap" },
                  { key: "origin_node", label: "Outlet" },
                  { key: "entity", label: "Record" },
                  { key: "event_type", label: "Event" },
                  { key: "entity_id", label: "Reference" },
                  { key: "document_version", label: "Version", numeric: true },
                  { key: "preview", label: "Payload", className: "max-w-[420px] whitespace-normal font-mono text-[11px]" },
                ]}
              />
            </div>

            {status.conflicts.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Conflicts</p>
                <DataTable
                  rows={status.conflicts.map((row) => ({
                    id: `${row.document_id}-${row.document_version}`,
                    document_id: row.document_id,
                    document_version: row.document_version,
                    origins: row.origins.join(", "),
                  })) as unknown as Row[]}
                  empty="No conflict."
                  columns={[
                    { key: "document_id", label: "Document" },
                    { key: "document_version", label: "Version", numeric: true },
                    { key: "origins", label: "Origins" },
                  ]}
                />
              </div>
            ) : null}

            <Notice tone="info" title="Read-only view">
              This screen shows what has arrived. It does not post a document, change stock or overwrite
              an outlet. A conflict is reported by document id and version and needs an authorized
              decision on the node that owns the document.
            </Notice>
          </>
        )}
      </SectionCard>
    </div>
  );
}
