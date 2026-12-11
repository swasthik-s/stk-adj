"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, EmptyState, JsonEditor, Notice, SectionCard, StatCard, TableSkeleton } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorMessage, formatBytes, formatNumber, getJson, sendJson } from "@/lib/api";

type StorageRow = {
  key: string;
  label: string;
  count?: number;
  expired_count?: number;
  oldest?: string | null;
  newest?: string | null;
};

type Message = { tone: "info" | "success" | "error"; text: string };

export default function SettingsWorkspace() {
  const [json, setJson] = useState("{}");
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<Message | null>(null);
  const [storage, setStorage] = useState<StorageRow[]>([]);
  const [storageBytes, setStorageBytes] = useState<number | null>(null);
  const [confirmPrune, setConfirmPrune] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const data = await getJson<Record<string, unknown>>("/api/settings");
      setJson(JSON.stringify(data, null, 2));
      setMessage({ tone: "success", text: "Settings loaded from MongoDB." });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Configuration is unavailable.") });
    } finally {
      setBusy(false);
    }
  }, []);

  const loadStorage = useCallback(async () => {
    try {
      const data = await getJson<{ collections: StorageRow[]; bytes: number }>("/api/settings/storage");
      setStorage(data.collections ?? []);
      setStorageBytes(data.bytes ?? null);
    } catch {
      setStorage([]);
      setStorageBytes(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [settings, storage] = await Promise.all([
          getJson<Record<string, unknown>>("/api/settings"),
          getJson<{ collections: StorageRow[]; bytes: number }>("/api/settings/storage").catch(() => null),
        ]);
        if (cancelled) return;
        setJson(JSON.stringify(settings, null, 2));
        if (storage) {
          setStorage(storage.collections ?? []);
          setStorageBytes(storage.bytes ?? null);
        }
      } catch (error) {
        if (!cancelled) setMessage({ tone: "error", text: errorMessage(error, "Configuration is unavailable.") });
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setBusy(true);
    try {
      const parsed = JSON.parse(json);
      await sendJson("/api/settings", parsed, "PUT");
      setMessage({ tone: "success", text: "Settings saved." });
      toast.success("Settings saved.");
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Invalid settings JSON or save failed.") });
    } finally {
      setBusy(false);
    }
  }

  async function prune() {
    setBusy(true);
    try {
      const data = await sendJson<{ deleted: Record<string, number> }>("/api/settings/prune", { confirm: true });
      setConfirmPrune(false);
      setMessage({ tone: "success", text: `Retention cleanup complete: ${JSON.stringify(data.deleted)}` });
      await loadStorage();
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Prune failed.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Application settings"
        description="Values are loaded from the existing app_settings document in MongoDB."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={load} disabled={busy}>
              <RefreshCw />
              Reload
            </Button>
            <BusyButton size="sm" busy={busy} onClick={save}>
              <Save />
              Save settings
            </BusyButton>
          </>
        }
      >
        <JsonEditor
          label="Settings (JSON)"
          value={json}
          onChange={setJson}
          rows={18}
          hint="Only keys with stored defaults are persisted; the PIN field is never returned."
        />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </SectionCard>

      <SectionCard
        title="Storage and retention"
        description="MongoDB collection counts and retention status."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={loadStorage}>
              <RefreshCw />
              Refresh
            </Button>
            <Button variant="destructive" size="sm" onClick={() => setConfirmPrune(true)} disabled={busy}>
              <Trash2 />
              Prune expired
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Stored" value={storageBytes === null ? "—" : formatBytes(storageBytes)} />
          <StatCard label="Collections" value={formatNumber(storage.length)} />
          <StatCard
            label="Expired records"
            value={formatNumber(storage.reduce((total, row) => total + Number(row.expired_count ?? 0), 0))}
          />
        </div>

        {busy && storage.length === 0 ? (
          <TableSkeleton rows={5} columns={5} />
        ) : storage.length === 0 ? (
          <EmptyState>Storage information is unavailable. Connect a database in the Database page.</EmptyState>
        ) : (
          <ScrollArea className="rounded-lg border border-border">
            <Table>
              <TableHeader className="bg-card">
                <TableRow>
                  <TableHead className="text-xs">Collection</TableHead>
                  <TableHead className="text-right text-xs">Records</TableHead>
                  <TableHead className="text-right text-xs">Expired</TableHead>
                  <TableHead className="text-xs">Oldest</TableHead>
                  <TableHead className="text-xs">Newest</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {storage.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="text-sm">{row.label}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{formatNumber(row.count ?? 0)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {formatNumber(row.expired_count ?? 0)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.oldest ? new Date(row.oldest).toLocaleDateString() : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.newest ? new Date(row.newest).toLocaleDateString() : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        )}
      </SectionCard>

      <Dialog open={confirmPrune} onOpenChange={setConfirmPrune}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Prune expired records</DialogTitle>
            <DialogDescription>
              Records older than the configured retention periods will be permanently deleted. This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmPrune(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={prune} disabled={busy}>
              <Trash2 />
              Prune records
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
