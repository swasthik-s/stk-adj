"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Loader2,
  RefreshCw,
  ServerCog,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";

import { CertificatesSection } from "@/components/certificates";
import { DataTable, cell } from "@/components/intel-shared";
import { Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { errorMessage, formatNumber, getJson, sendJson } from "@/lib/api";
import type { CatchUpResult, MeshStatus, PushResult } from "@/lib/mesh";

/**
 * One node: its identity, its peers, what is still pending, and what it has
 * received. Every number comes from this node's own database. When the node is
 * not configured the screen shows the exact settings that are missing.
 */
export default function NetworkWorkspace() {
  const [status, setStatus] = useState<MeshStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [pushing, setPushing] = useState<string | null>(null);
  const [pulling, setPulling] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      setStatus(await getJson<MeshStatus>("/api/mesh/status"));
      setError(null);
    } catch (failure) {
      setStatus(null);
      setError(errorMessage(failure, "The local service did not answer."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void reload(), 0);
    return () => clearTimeout(timer);
  }, [reload]);

  async function push(peer?: string) {
    setPushing(peer ?? "all");
    try {
      const result = await sendJson<PushResult>("/api/mesh/push", peer ? { peer } : {});
      if (result.acked > 0) toast.success(`${formatNumber(result.acked)} event(s) acknowledged.`);
      else toast.info(result.failed.length ? `No peer accepted: ${result.failed.join(", ")}` : "Nothing was pending.");
      await reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The push failed."));
    } finally {
      setPushing(null);
    }
  }

  async function catchUp(peer: string) {
    setPulling(peer);
    try {
      const result = await sendJson<CatchUpResult>("/api/mesh/catch-up", { peer });
      toast.success(
        `Recovered ${formatNumber(result.accepted)} event(s) from ${peer}. ${formatNumber(result.duplicate)} were already here.`,
      );
      await reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The recovery failed."));
    } finally {
      setPulling(null);
    }
  }

  if (error) {
    return (
      <SectionCard
        title="Node & sync"
        description="This screen reads the local node database only."
        actions={
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Check again
          </Button>
        }
      >
        <Notice tone="error" title="This PC is not a mesh node">
          {error}
        </Notice>
        <div className="pt-2">
          <CertificatesSection />
        </div>
      </SectionCard>
    );
  }

  if (!status) {
    return (
      <SectionCard title="Node & sync">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Reading the node database…
        </div>
      </SectionCard>
    );
  }

  const peerRows = status.peers.map((peer) => ({
    id: peer.peer_id,
    peer: peer.peer_id,
    role: peer.role,
    url: peer.url ?? "—",
    state: peer.active ? "Allowed" : "Blocked",
    direction: peer.outbound ? "Send and receive" : "Receive only",
    entities: peer.entities?.length ? peer.entities.join(", ") : "All",
  }));

  const freshnessRows = status.freshness.map((row) => ({
    id: row.origin_node,
    origin: row.origin_node,
    events: row.events,
    last_event: row.last_event,
    last_received: row.last_received,
  }));

  const outboxRows = status.outbox.map((row) => ({
    id: `${row.destination}-${row.state}`,
    destination: row.destination,
    state: row.state,
    count: row.n,
  }));

  const rejectRows = status.rejects.map((row, index) => ({
    id: `${index}-${row.seen_at}`,
    reason: row.reason,
    peer: row.peer_id ?? "—",
    event: row.event_id ?? "—",
    seen: row.seen_at,
  }));

  const conflictRows = status.conflicts.map((row) => ({
    id: `${row.document_id}-${row.document_version}`,
    document: row.document_id,
    version: row.document_version,
    origins: row.origins.join(", "),
  }));

  return (
    <div className="space-y-4">
      <SectionCard
        title="Node & sync"
        description="This installation is one node with its own database and event log. The table shows what each peer has acknowledged, not a single global “sent” flag."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
            <Button size="sm" onClick={() => void push()} disabled={pushing !== null || status.peers.length === 0}>
              {pushing === "all" ? <Loader2 className="animate-spin" /> : <ArrowUpFromLine />}
              Send pending
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="This node"
            value={status.node?.node_id ?? "—"}
            icon={ServerCog}
            note={status.node ? `${status.node.kind} · ${status.node.name}` : undefined}
          />
          <StatCard label="Events stored" value={formatNumber(status.events.total)} note={status.software.schema} />
          <StatCard
            label="Pending to peers"
            value={formatNumber(status.pending)}
            icon={status.pending > 0 ? ArrowUpFromLine : undefined}
            note={status.pending > 0 ? "Not yet acknowledged" : "Every peer has acknowledged"}
          />
          <StatCard
            label="Conflicts"
            value={formatNumber(status.conflicts.length)}
            icon={status.conflicts.length > 0 ? TriangleAlert : undefined}
            note={status.conflicts.length > 0 ? "Needs an authorized decision" : "None reported"}
          />
        </div>

        <Notice tone="info" title="Node database">
          {status.database}
          {status.url ? ` · reachable at ${status.url}` : " · no public URL is set"}
        </Notice>

        {status.rejects.length > 0 ? (
          <Notice tone="warning" title="Refused envelopes">
            {formatNumber(status.rejects.length)} recent refusal(s). A refused envelope is not applied and
            stays in the outbox of the sender.
          </Notice>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Peers"
        description="Only a peer in this list can send events. Sending and receiving are separate permissions."
      >
        <DataTable
          columns={[
            { key: "peer", label: "Node" },
            { key: "role", label: "Role" },
            { key: "url", label: "URL" },
            { key: "state", label: "Access" },
            { key: "direction", label: "Permission" },
            { key: "entities", label: "Entities" },
            {
              key: "actions",
              label: "",
              render: (row) => (
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pushing !== null}
                    onClick={() => void push(String(row.peer))}
                  >
                    {pushing === row.peer ? <Loader2 className="animate-spin" /> : <ArrowUpFromLine />}
                    Send
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pulling !== null}
                    onClick={() => void catchUp(String(row.peer))}
                  >
                    {pulling === row.peer ? <Loader2 className="animate-spin" /> : <ArrowDownToLine />}
                    Recover
                  </Button>
                </div>
              ),
            },
          ]}
          rows={peerRows}
          empty="No peer is configured on this node. Add peers to STOX_PEERS and restart the local service."
        />
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Delivery per destination"
          description="An event counts as sent only after that peer has committed it."
        >
          <DataTable
            columns={[
              { key: "destination", label: "Destination" },
              { key: "state", label: "State" },
              { key: "count", label: "Events", numeric: true },
            ]}
            rows={outboxRows}
            empty="No event has been queued for a peer yet."
          />
        </SectionCard>

        <SectionCard
          title="Data freshness"
          description="The last event and the last receipt per origin node."
        >
          <DataTable
            columns={[
              { key: "origin", label: "Origin" },
              { key: "events", label: "Events", numeric: true },
              { key: "last_event", label: "Last event" },
              { key: "last_received", label: "Last received" },
            ]}
            rows={freshnessRows}
            empty="This node has no events yet."
          />
        </SectionCard>
      </div>

      {status.conflicts.length > 0 ? (
        <SectionCard
          title="Conflicts"
          description="Two different documents carry the same id and version. Nothing is merged or overwritten."
        >
          <DataTable
            columns={[
              { key: "document", label: "Document" },
              { key: "version", label: "Version", numeric: true },
              { key: "origins", label: "Origins" },
            ]}
            rows={conflictRows}
            empty="No conflict."
          />
        </SectionCard>
      ) : null}

      <SectionCard
        title="Refused envelopes"
        description="Every refusal keeps its reason. The sender must correct the event or the permission."
      >
        <DataTable
          columns={[
            { key: "reason", label: "Reason" },
            { key: "peer", label: "From" },
            { key: "event", label: "Event" },
            { key: "seen", label: "Seen" },
          ]}
          rows={rejectRows}
          empty={cell("No envelope was refused.")}
        />
      </SectionCard>

      <CertificatesSection />

      <Notice tone="info" title="What this screen does not do">
        It does not change stock or post a document. It shows replication state and lets an operator retry
        delivery or recovery. Automatic peer discovery is not built yet.
        <Badge variant="outline" className="ml-2">
          {status.software.software} · {status.software.schema}
        </Badge>
      </Notice>
    </div>
  );
}
