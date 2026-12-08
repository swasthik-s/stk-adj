"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Eye, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { EmptyState, Notice, SectionCard, TableSkeleton } from "@/components/ui-kit";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadBlob, errorMessage, formatBytes, formatCurrency, formatNumber, getJson, saveBlob, sendJson } from "@/lib/api";

type Entry = Record<string, unknown>;
type Kind = "sessions" | "snapshots" | "runs" | "batches";

const KINDS: { value: Kind; label: string }[] = [
  { value: "sessions", label: "Sessions" },
  { value: "snapshots", label: "Snapshots" },
  { value: "runs", label: "Runs" },
  { value: "batches", label: "Batches" },
];

function entryLabel(item: Entry, index: number): string {
  const label = item.label ?? item.note ?? item.ref ?? item.id;
  return label == null || label === "" ? `Record ${index + 1}` : String(label);
}

function entryDetail(item: Entry, kind: Kind): string {
  if (kind === "sessions") {
    return `${formatNumber(item.neg_lines ?? 0)} lines · ${formatCurrency(item.neg_value ?? 0)}`;
  }
  if (kind === "batches") {
    return `${formatNumber(item.n_files ?? 0)} files · ${formatBytes(item.bytes ?? 0)}`;
  }
  if (kind === "runs") {
    return `${formatNumber(item.n_candidates ?? 0)} candidates · ${item.mode ?? "—"}`;
  }
  return String(item.note ?? item.kind ?? "—");
}

export default function ArchiveWorkspace({ onRestore }: { onRestore: (session: Entry) => void }) {
  const [kind, setKind] = useState<Kind>("sessions");
  const [items, setItems] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [detail, setDetail] = useState<Entry | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: Kind; id: string; label: string } | null>(null);

  const load = useCallback(async (next: Kind) => {
    setBusy(true);
    setMessage("");
    try {
      const data = await getJson<{ items: Entry[] }>(`/api/archive/${next}`);
      setItems(data.items ?? []);
      setKind(next);
    } catch (error) {
      setItems([]);
      setMessage(errorMessage(error, "Archive unavailable. Configure MongoDB to enable history."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getJson<{ items: Entry[] }>("/api/archive/sessions");
        if (!cancelled) setItems(data.items ?? []);
      } catch (error) {
        if (!cancelled) {
          setMessage(errorMessage(error, "Archive unavailable. Configure MongoDB to enable history."));
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function view(id: string) {
    try {
      setDetail(await getJson<Entry>(`/api/archive/${kind}/${id}`));
    } catch (error) {
      setMessage(errorMessage(error, "Could not open the record."));
    }
  }

  async function restoreSession(id: string) {
    try {
      const data = await getJson<Entry>(`/api/archive/sessions/${id}`);
      onRestore(data);
      toast.success("Saved session loaded into Negative stock.");
    } catch (error) {
      setMessage(errorMessage(error, "Restore failed."));
    }
  }

  async function restoreRun(id: string) {
    try {
      const data = await getJson<Entry>(`/api/archive/runs/${id}`);
      onRestore(data);
      toast.success("Matching run restored to Negative stock.");
    } catch (error) {
      setMessage(errorMessage(error, "Run restore failed."));
    }
  }

  async function downloadFile(batch: Entry, file: Entry) {
    try {
      const { blob } = await downloadBlob(
        `/api/archive/batches/${encodeURIComponent(String(batch.id))}/files/${encodeURIComponent(String(file.name))}`,
      );
      saveBlob(blob, String(file.name));
    } catch (error) {
      setMessage(errorMessage(error, "Download failed."));
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { kind: targetKind, id } = pendingDelete;
    try {
      await sendJson(`/api/archive/${targetKind}/${id}`, null, "DELETE");
      setPendingDelete(null);
      await load(targetKind);
      toast.success("Record deleted.");
    } catch (error) {
      setMessage(errorMessage(error, "Delete failed."));
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Persistent archive"
        description="Records are read from the existing MongoDB database; this workspace does not create a replacement archive."
        actions={
          <Button variant="outline" size="sm" onClick={() => load(kind)} disabled={busy}>
            <RefreshCw />
            Refresh
          </Button>
        }
      >
        <Tabs value={kind} onValueChange={(value) => load(value as Kind)}>
          <TabsList>
            {KINDS.map((item) => (
              <TabsTrigger key={item.value} value={item.value}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {message ? <Notice tone="error">{message}</Notice> : null}
      </SectionCard>

      <SectionCard title={`${KINDS.find((item) => item.value === kind)?.label} (${items.length})`}>
        {busy && items.length === 0 ? (
          <TableSkeleton rows={6} columns={4} />
        ) : items.length === 0 ? (
          <EmptyState>No records. Configure MongoDB, then refresh.</EmptyState>
        ) : (
          <ScrollArea className="max-h-[560px] rounded-lg border border-border">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="text-xs">Record</TableHead>
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Details</TableHead>
                  <TableHead className="text-right text-xs">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item, index) => (
                  <TableRow key={String(item.id ?? index)}>
                    <TableCell className="max-w-[260px] truncate text-sm">{entryLabel(item, index)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {item.at ? new Date(String(item.at)).toLocaleString() : "—"}
                    </TableCell>
                    <TableCell className="max-w-[260px] truncate text-xs text-muted-foreground">
                      {entryDetail(item, kind)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {kind === "batches" &&
                          ((item.files as Entry[] | undefined) ?? []).map((file: Entry) => (
                            <Button
                              key={String(file.name)}
                              variant="outline"
                              size="xs"
                              onClick={() => downloadFile(item, file)}
                            >
                              <Download />
                              {String(file.name)}
                            </Button>
                          ))}
                        {kind === "sessions" ? (
                          <>
                            <Button variant="outline" size="xs" onClick={() => restoreSession(String(item.id))}>
                              <RotateCcw />
                              Restore
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Delete session"
                              onClick={() =>
                                setPendingDelete({ kind, id: String(item.id), label: entryLabel(item, index) })
                              }
                            >
                              <Trash2 />
                            </Button>
                          </>
                        ) : null}
                        {kind === "runs" ? (
                          <Button variant="outline" size="xs" onClick={() => restoreRun(String(item.id))}>
                            <RotateCcw />
                            Restore
                          </Button>
                        ) : null}
                        {kind === "batches" ? (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Delete batch"
                            onClick={() =>
                              setPendingDelete({ kind, id: String(item.id), label: entryLabel(item, index) })
                            }
                          >
                            <Trash2 />
                          </Button>
                        ) : null}
                        {kind === "snapshots" ? (
                          <Button variant="outline" size="xs" onClick={() => view(String(item.id))}>
                            <Eye />
                            View
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        )}
      </SectionCard>

      <Dialog open={detail !== null} onOpenChange={(open) => (open ? null : setDetail(null))}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Snapshot detail</DialogTitle>
            <DialogDescription>Read-only record returned by the MongoDB archive.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[60vh] rounded-lg border border-border bg-secondary/30 p-3">
            <pre className="text-xs leading-relaxed whitespace-pre-wrap">
              {JSON.stringify(detail, null, 2)}
            </pre>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetail(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingDelete !== null} onOpenChange={(open) => (open ? null : setPendingDelete(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete record</DialogTitle>
            <DialogDescription>
              {pendingDelete ? `“${pendingDelete.label}” will be permanently removed from MongoDB.` : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              <Trash2 />
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
