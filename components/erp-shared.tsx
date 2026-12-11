"use client";

import { useCallback, useEffect, useState } from "react";
import { Database, Loader2 } from "lucide-react";

import { Notice } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { errorMessage, sendJson } from "@/lib/api";
import { ERP_TABLES, erpGet } from "@/lib/erp";
import type { ErpStatus } from "@/lib/erp";

/** One schema-status reader, used by the ERP and the operations tables. */
function useSchemaStatus(url: string) {
  const [status, setStatus] = useState<ErpStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [migrating, setMigrating] = useState(false);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      setStatus(await erpGet<ErpStatus>(url));
      setError(null);
    } catch (failure) {
      setStatus(null);
      setError(errorMessage(failure, "The local service did not answer."));
    } finally {
      setBusy(false);
    }
  }, [url]);

  useEffect(() => {
    const timer = setTimeout(() => void reload(), 0);
    return () => clearTimeout(timer);
  }, [reload]);

  const migrate = useCallback(async () => {
    setMigrating(true);
    try {
      await sendJson<{ ok: boolean; detail: string }>("/api/intel/migrate", {});
      await reload();
    } finally {
      setMigrating(false);
    }
  }, [reload]);

  return { status, error, busy, migrating, reload, migrate };
}

/** The procurement, finance and user tables, from /api/erp/status. */
export function useErpStatus() {
  return useSchemaStatus("/api/erp/status");
}

/** The warehouse, accounting, people, production, asset and CRM tables. */
export function useOpsStatus() {
  return useSchemaStatus("/api/ops/status");
}

/**
 * A screen gate. When a table is missing the screen names every missing table
 * instead of showing an empty table that looks like "no data".
 */
export function ErpGate({
  status,
  error,
  busy,
  needs = ERP_TABLES,
  onMigrate,
  migrating,
  children,
}: {
  status: ErpStatus | null;
  error: string | null;
  busy: boolean;
  needs?: string[];
  onMigrate: () => void;
  migrating: boolean;
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <Notice tone="error" title="The ERP tables did not answer">
        {error}
      </Notice>
    );
  }
  if (!status) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className={busy ? "size-4 animate-spin" : "size-4"} />
        Checking the Stox tables…
      </div>
    );
  }
  const missing = needs.filter((table) => !status.tables?.[table]);
  if (missing.length > 0) {
    return (
      <div className="space-y-3">
        <Notice tone="error" title="The ERP tables are missing">
          Supabase has no {missing.join(", ")}. Apply the Stox migration to create them. No existing
          table is changed and no row is deleted.
        </Notice>
        <Button variant="outline" size="sm" onClick={onMigrate} disabled={migrating}>
          {migrating ? <Loader2 className="animate-spin" /> : <Database />}
          Apply Stox migration
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {status.detail ? (
        <Notice tone="info" title="Next step">
          {status.detail}
        </Notice>
      ) : null}
      {children}
    </div>
  );
}
