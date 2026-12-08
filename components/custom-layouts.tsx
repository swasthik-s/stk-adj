"use client";

import { useCallback, useEffect, useState } from "react";
import { FileDown, RefreshCw, Save, ScanSearch, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, FileDrop, JsonEditor, ListSkeleton, Notice, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadBlob, errorMessage, getJson, saveBlob, sendJson } from "@/lib/api";
import { uploadPrivateFile } from "@/lib/blob-upload";

type SavedLayout = { kind: string; filename: string; note?: string; at?: string };

type Message = { tone: "info" | "success" | "warning" | "error"; text: string };

const DEFAULT_HEADER = JSON.stringify(
  {
    date: "08-12-2026",
    vendor: "",
    maingrp: "",
    reason: "",
    remark: "",
    prepared: "",
    purchaser: "",
    approved: "",
  },
  null,
  2,
);

const DEFAULT_ROWS = JSON.stringify(
  [{ desc: "Example item", single: "6291100000000", cost: 10, rsp: 15 }],
  null,
  2,
);

export default function CustomLayoutWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [pathname, setPathname] = useState("");
  const [layout, setLayout] = useState("");
  const [layoutKind, setLayoutKind] = useState("creation");
  const [savedKind, setSavedKind] = useState("");
  const [savedLayouts, setSavedLayouts] = useState<SavedLayout[]>([]);
  const [header, setHeader] = useState(DEFAULT_HEADER);
  const [rows, setRows] = useState(DEFAULT_ROWS);
  const [busy, setBusy] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [message, setMessage] = useState<Message | null>(null);

  const refreshSaved = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const data = await getJson<{ items: SavedLayout[] }>("/api/layouts/saved");
      setSavedLayouts(data.items ?? []);
    } catch {
      setSavedLayouts([]);
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getJson<{ items: SavedLayout[] }>("/api/layouts/saved");
        if (!cancelled) setSavedLayouts(data.items ?? []);
      } catch {
        if (!cancelled) setSavedLayouts([]);
      } finally {
        if (!cancelled) setLoadingSaved(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function scan() {
    if (!file) return;
    setBusy(true);
    setMessage({ tone: "info", text: "Scanning workbook structure…" });
    try {
      const stored = await uploadPrivateFile(file);
      setPathname(stored.pathname);
      setSavedKind("");
      const data = await sendJson<{ layout: unknown; sheets: string[] }>("/api/layouts/scan/blob", {
        pathname: stored.pathname,
      });
      setLayout(JSON.stringify(data.layout, null, 2));
      setMessage({
        tone: "success",
        text: "Template scanned. Review the detected field mapping before filling.",
      });
    } catch (error) {
      const text = errorMessage(error, "Scan failed.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  async function saveLayout() {
    if (!pathname || !layout) return;
    setBusy(true);
    try {
      await sendJson("/api/layouts/save", { pathname, kind: layoutKind, layout: JSON.parse(layout) });
      setSavedKind(layoutKind);
      await refreshSaved();
      setMessage({ tone: "success", text: `Saved the ${layoutKind} layout to MongoDB.` });
    } catch (error) {
      const text = errorMessage(error, "Layout save failed.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  async function loadSaved(kind: string) {
    setBusy(true);
    try {
      const data = await getJson<{ layout: unknown; filename: string }>(`/api/layouts/saved/${kind}`);
      setLayout(JSON.stringify(data.layout, null, 2));
      setSavedKind(kind);
      setPathname("");
      setLayoutKind(kind);
      setMessage({ tone: "info", text: `Loaded the saved ${kind} layout (${data.filename}).` });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Could not load the layout.") });
    } finally {
      setBusy(false);
    }
  }

  async function deleteSaved(kind: string) {
    try {
      await sendJson(`/api/layouts/saved/${kind}`, null, "DELETE");
      await refreshSaved();
      toast.success("Saved layout deleted.");
    } catch (error) {
      toast.error(errorMessage(error, "Delete failed."));
    }
  }

  async function fill() {
    if (!layout) {
      setMessage({ tone: "warning", text: "Scan or load a saved layout first." });
      return;
    }
    if (!pathname && !savedKind) {
      setMessage({ tone: "warning", text: "No source workbook. Scan a new template or load a saved layout." });
      return;
    }
    setBusy(true);
    try {
      const parsedRows = JSON.parse(rows);
      if (!Array.isArray(parsedRows)) throw new Error("Rows must be a JSON array.");
      const payload = { layout: JSON.parse(layout), header: JSON.parse(header), rows: parsedRows };
      const url = pathname ? "/api/layouts/fill/blob" : `/api/layouts/fill/saved/${savedKind}`;
      const { blob } = await downloadBlob(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          pathname,
          filename: "STK-ADJ-Custom-Layout.xlsx",
        }),
      });
      saveBlob(blob, "STK-ADJ-Custom-Layout.xlsx");
      setMessage({
        tone: "success",
        text: "Workbook generated. Verify barcode columns, formulas, merged cells and print layout.",
      });
    } catch (error) {
      const text = errorMessage(error, "Could not fill the template.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Upload an existing Excel template"
        description="XLSX and XLSM are supported. Original workbook styles and merged cells are retained."
        actions={
          <BusyButton busy={busy} disabled={!file} onClick={scan}>
            <ScanSearch />
            {busy ? "Scanning…" : "Scan template"}
          </BusyButton>
        }
      >
        <FileDrop
          accept=".xlsx,.xlsm"
          label="Workbook template"
          hint="XLSX or XLSM"
          file={file}
          onFile={(selection) => {
            setFile(selection);
            setLayout("");
            setPathname("");
            setSavedKind("");
          }}
          disabled={busy}
        />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </SectionCard>

      <SectionCard
        title="Saved layouts"
        description="One active workbook layout per request type, stored in MongoDB."
        actions={
          <Button variant="outline" size="sm" onClick={refreshSaved}>
            <RefreshCw />
            Refresh
          </Button>
        }
      >
        {loadingSaved ? (
          <ListSkeleton rows={2} />
        ) : savedLayouts.length === 0 ? (
          <Notice tone="info">No saved layouts. Scan a template and save its mapping to reuse it later.</Notice>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {savedLayouts.map((item) => (
              <div
                key={item.kind}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium capitalize">{item.kind}</p>
                  <p className="truncate text-xs text-muted-foreground">{item.filename}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="outline" size="sm" onClick={() => loadSaved(item.kind)}>
                    Load
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${item.kind} layout`}
                    onClick={() => deleteSaved(item.kind)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {layout ? (
        <>
          <SectionCard
            title="Detected layout mapping"
            description="Review the sheet, field cells, data start row and output columns. The JSON is editable."
            actions={
              <>
                <Select value={layoutKind} onValueChange={setLayoutKind}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="creation">Creation</SelectItem>
                    <SelectItem value="activation">Activation</SelectItem>
                    <SelectItem value="description">Description</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="outline" size="sm" onClick={saveLayout} disabled={busy || !pathname}>
                  <Save />
                  Save layout
                </Button>
              </>
            }
          >
            <JsonEditor label="Layout (JSON)" value={layout} onChange={setLayout} rows={14} />
          </SectionCard>

          <SectionCard
            title="Fill the template"
            description="Header values and rows are written into the mapped cells."
            actions={
              <BusyButton busy={busy} onClick={fill}>
                <FileDown />
                Fill and download
              </BusyButton>
            }
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <JsonEditor label="Header values (JSON)" value={header} onChange={setHeader} rows={10} />
              <JsonEditor label="Rows to write (JSON array)" value={rows} onChange={setRows} rows={10} />
            </div>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
