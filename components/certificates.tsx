"use client";

import { useCallback, useEffect, useState } from "react";
import { Fingerprint, KeyRound, Loader2, RefreshCw, ShieldCheck, ShieldX } from "lucide-react";
import { toast } from "sonner";

import { DataTable } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, getJson, sendJson } from "@/lib/api";
import type { Row } from "@/lib/intel";

type NodeCertificate = {
  fingerprint: string;
  subject: string;
  names: string[];
  not_after: string;
  revoked: boolean;
  this_node: boolean;
};

type Identity = {
  folder: string;
  ca: boolean;
  ca_fingerprint: string | null;
  revoked: number;
  nodes: NodeCertificate[];
  tls: boolean;
  node: { fingerprint: string; not_after: string } | null;
};

/**
 * The cluster CA and the per-node certificates. A private key stays on the
 * machine that made it; this screen never shows one.
 */
export function CertificatesSection() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [working, setWorking] = useState(false);
  const [nodeId, setNodeId] = useState("");
  const [revokeId, setRevokeId] = useState("");

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      setIdentity(await getJson<Identity>("/api/mesh/identity"));
      setError(null);
    } catch (failure) {
      setIdentity(null);
      setError(errorMessage(failure, "The local service did not answer."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void reload(), 0);
    return () => clearTimeout(timer);
  }, [reload]);

  async function act(action: string, extra: Record<string, unknown>, done: string) {
    setWorking(true);
    try {
      await sendJson("/api/mesh/identity", { action, ...extra });
      toast.success(done);
      await reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The certificate step failed."));
    } finally {
      setWorking(false);
    }
  }

  if (error) {
    return (
      <SectionCard title="Certificates & TLS" description="Per-node identity for the mesh.">
        <Notice tone="error" title="The identity folder did not answer">
          {error}
        </Notice>
      </SectionCard>
    );
  }

  const rows = (identity?.nodes ?? []).map((row) => ({
    id: row.fingerprint,
    subject: row.subject,
    fingerprint: `${row.fingerprint.slice(0, 16)}…`,
    names: row.names.join(", ") || "—",
    not_after: row.not_after,
    state: row.revoked ? "Revoked" : row.this_node ? "This node" : "Trusted",
  }));

  return (
    <SectionCard
      title="Certificates & TLS"
      description="One cluster CA signs one certificate per node. A peer request is signed with the node key, and a revoked certificate is refused on every request."
      actions={
        <Button variant="outline" size="sm" onClick={() => void reload()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Refresh
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Cluster CA"
            value={identity?.ca ? "Ready" : "Missing"}
            icon={identity?.ca ? ShieldCheck : ShieldX}
            note={identity?.ca_fingerprint ? `${identity.ca_fingerprint.slice(0, 16)}…` : "Create it once"}
          />
          <StatCard label="Certificates" value={String(identity?.nodes.length ?? 0)} />
          <StatCard label="Revoked" value={String(identity?.revoked ?? 0)} />
          <StatCard
            label="TLS"
            value={identity?.tls ? "Required" : "Not required"}
            note="Set STOX_TLS=1 and use https:// peer URLs"
          />
        </div>

        {!identity?.ca ? (
          <Notice tone="warning" title="No cluster CA yet">
            A node certificate must be signed by one CA. Create it once, then copy ca.pem to every
            node before any node leaves a trusted LAN.
          </Notice>
        ) : null}

        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
          <Field label="Node id for a new certificate" className="min-w-48">
            <Input
              value={nodeId}
              onChange={(event) => setNodeId(event.target.value.toUpperCase())}
              placeholder="OUT-003"
              className="h-8 w-40 text-xs"
            />
          </Field>
          <Button
            size="sm"
            onClick={() => void act("ca", {}, "Cluster CA created.")}
            disabled={working || Boolean(identity?.ca)}
          >
            {working ? <Loader2 className="animate-spin" /> : <KeyRound />}
            Create CA
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void act("node", { node_id: nodeId }, "Node certificate created.")}
            disabled={working || !identity?.ca || !nodeId.trim()}
          >
            {working ? <Loader2 className="animate-spin" /> : <Fingerprint />}
            Issue certificate
          </Button>
        </div>

        <DataTable
          columns={[
            { key: "subject", label: "Certificate" },
            { key: "fingerprint", label: "Fingerprint" },
            { key: "names", label: "Names" },
            { key: "not_after", label: "Valid until" },
            {
              key: "state",
              label: "State",
              render: (row) => (
                <Badge
                  variant="outline"
                  className={
                    String(row.state) === "Revoked"
                      ? "border-destructive/40 bg-destructive/10 text-destructive"
                      : "border-success/40 bg-success/10 text-success"
                  }
                >
                  {String(row.state)}
                </Badge>
              ),
            },
          ]}
          rows={rows as unknown as Row[]}
          empty="No node certificate yet."
        />

        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
          <Field label="Fingerprint to revoke" className="min-w-72 flex-1">
            <Input
              value={revokeId}
              onChange={(event) => setRevokeId(event.target.value)}
              placeholder="64 hexadecimal characters"
              className="h-8 w-full font-mono text-xs"
            />
          </Field>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void act("revoke", { fingerprint: revokeId, reason: "Revoked on this screen" },
                "Certificate revoked.")
            }
            disabled={working || revokeId.trim().length !== 64}
          >
            {working ? <Loader2 className="animate-spin" /> : <ShieldX />}
            Revoke
          </Button>
        </div>

        <Notice tone="info" title="How a peer request is checked now">
          A request carries the node name, the time, the body hash and an Ed25519 signature with the
          node key. The receiver checks the cluster CA, the certificate end date and the revocation
          list before it reads the body. A request without a certificate still uses the shared
          cluster key, so an older node keeps working.
        </Notice>
        <p className="text-xs text-muted-foreground">
          Key folder: {identity?.folder ?? "—"}. Create or check certificates from a terminal with
          <code className="mx-1 rounded bg-muted px-1">scripts/make_node_identity.py</code>
          when this screen is not available.
        </p>
      </div>
    </SectionCard>
  );
}
