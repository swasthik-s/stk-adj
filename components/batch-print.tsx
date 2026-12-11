"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Download,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Usb,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/ui-kit";
import { LabelPreview, previewScale } from "@/components/label-preview";
import { PrinterDialog } from "@/components/printer-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  BATCH_FIELDS,
  MAX_IMPORT_ROWS,
  batchRow,
  buildBatchZpl,
  downloadBatchPrn,
  guessMapping,
  hydrateDesign,
  looksLikeHeaderRow,
  mergeDesign,
  parseDelimited,
  rowsFromMatrix,
  sampleRows,
} from "@/lib/label-batch";
import { DirectPrintError, isDisconnectError } from "@/lib/direct-print";
import { readPrinterMedia } from "@/lib/printer-media";
import { isDesktopHost, onDesktopPrintersChanged, restoreDesktopPrinter } from "@/lib/desktop-printers";
import type { DirectPrinter } from "@/lib/direct-print";
import type { BatchRow, ColumnMapping } from "@/lib/label-batch";
import {
  DEFAULT_TEMPLATE_ID,
  builtinTemplates,
  defaultTemplate,
  deleteLabelTemplate,
  loadLabelTemplates,
  saveLabelTemplate,
} from "@/lib/label-templates";
import type { LabelTemplate } from "@/lib/label-templates";
import { fitElements } from "@/lib/zpl";
import type { LabelDesign } from "@/lib/zpl";
import { cn } from "@/lib/utils";

type ImportState = {
  fileName: string;
  matrix: string[][];
  hasHeader: boolean;
  headers: string[];
  mapping: ColumnMapping;
};

function numeric(value: string, fallback: number) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function headersFor(matrix: string[][], hasHeader: boolean) {
  const width = matrix.reduce((max, cells) => Math.max(max, cells.length), 0);
  return Array.from({ length: width }, (_, index) =>
    hasHeader ? matrix[0]?.[index]?.trim() || `Column ${index + 1}` : `Column ${index + 1}`,
  );
}

/** Header-less files default to the order used in the upload copy: barcode, item, price, SKU. */
function positionalMapping(width: number): ColumnMapping {
  return {
    barcode: width > 0 ? 0 : -1,
    itemName: width > 1 ? 1 : -1,
    price: width > 2 ? 2 : -1,
    sku: width > 3 ? 3 : -1,
  };
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] text-muted-foreground">{label}</Label>
      <div className="relative">
        <Input
          type="number"
          inputMode="numeric"
          value={value}
          min={min}
          max={max}
          onChange={(event) => onChange(numeric(event.target.value, value))}
          className="h-7 pr-8 text-xs tabular-nums"
        />
        {suffix ? (
          <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] text-muted-foreground">
            {suffix}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function PanelHeading({ children, trailing }: { children: React.ReactNode; trailing?: React.ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
      <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">{children}</p>
      {trailing ? <span className="text-[10px] text-muted-foreground">{trailing}</span> : null}
    </div>
  );
}

export default function BatchPrintWorkspace() {
  const [templates, setTemplates] = useState<LabelTemplate[]>(() => builtinTemplates());
  const [templateId, setTemplateId] = useState(DEFAULT_TEMPLATE_ID);
  const [design, setDesign] = useState<LabelDesign>(() => defaultTemplate().design);
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [tab, setTab] = useState<"data" | "preview">("data");
  const [busy, setBusy] = useState<"template" | "print" | "prn" | "copy" | "size" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const [printer, setPrinter] = useState<DirectPrinter | null>(null);
  const [printerOpen, setPrinterOpen] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const printerRef = useRef<DirectPrinter | null>(null);

  useEffect(() => {
    printerRef.current = printer;
  }, [printer]);

  useEffect(
    () => () => {
      void printerRef.current?.close();
    },
    [],
  );

  useEffect(() => {
    let live = true;
    async function load() {
      const stored = loadLabelTemplates();
      if (live) setTemplates([...builtinTemplates(), ...stored]);
    }
    void load();
    return () => {
      live = false;
    };
  }, []);

  // Desktop: the printer chosen once is reused on every launch. The engine only
  // reports a change when a queue appears, disappears, or its driver/port moves.
  useEffect(() => {
    if (!isDesktopHost()) return;
    let live = true;

    async function sync() {
      const restored = await restoreDesktopPrinter();
      if (live) setPrinter(restored);
    }

    void sync();
    const stop = onDesktopPrintersChanged(() => {
      void sync();
    });

    return () => {
      live = false;
      stop();
    };
  }, []);

  const selectedRow = rows.find((row) => row.id === selectedRowId) ?? rows[0] ?? null;
  const selectedIndex = selectedRow ? rows.indexOf(selectedRow) : -1;
  const activeTemplate = templates.find((template) => template.id === templateId) ?? null;
  const mergedPreview = useMemo(
    () => (selectedRow ? mergeDesign(design, selectedRow) : design),
    [design, selectedRow],
  );
  const copies = Math.max(1, Math.min(9999, Math.round(design.settings.copies)));
  const totalLabels = rows.length * copies;

  async function chooseTemplate(id: string) {
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    setBusy("template");
    try {
      const hydrated = await hydrateDesign(template.design);
      setDesign(hydrated);
      setTemplateId(id);
    } finally {
      setBusy(null);
    }
  }

  function reloadTemplates() {
    setTemplates([...builtinTemplates(), ...loadLabelTemplates()]);
    toast.success("Template list refreshed");
  }

  function removeTemplate() {
    if (!activeTemplate || activeTemplate.builtin) return;
    deleteLabelTemplate(activeTemplate.id);
    setTemplates([...builtinTemplates(), ...loadLabelTemplates()]);
    setTemplateId(DEFAULT_TEMPLATE_ID);
    setDesign(defaultTemplate().design);
    toast.success("Template deleted");
  }

  async function importFile(file: File) {
    try {
      const text = await file.text();
      const matrix = parseDelimited(text);
      if (matrix.length === 0) {
        toast.error("That file has no rows");
        return;
      }
      const hasHeader = looksLikeHeaderRow(matrix[0]);
      const width = matrix.reduce((max, cells) => Math.max(max, cells.length), 0);
      setImportState({
        fileName: file.name,
        matrix,
        hasHeader,
        headers: headersFor(matrix, hasHeader),
        mapping: hasHeader ? guessMapping(matrix[0]) : positionalMapping(width),
      });
    } catch {
      toast.error("That file could not be read");
    }
  }

  function toggleHeader(hasHeader: boolean) {
    setImportState((current) =>
      current
        ? {
            ...current,
            hasHeader,
            // Column positions do not move, so keep the current mapping in place.
            headers: headersFor(current.matrix, hasHeader),
            mapping: hasHeader ? guessMapping(current.matrix[0]) : current.mapping,
          }
        : current,
    );
  }

  function confirmImport() {
    if (!importState) return;
    const nextRows = rowsFromMatrix(importState.matrix, importState.hasHeader, importState.mapping);
    if (nextRows.length === 0) {
      toast.error("No rows matched the selected columns");
      return;
    }
    setRows(nextRows);
    setSelectedRowId(nextRows[0]?.id ?? null);
    setTab("data");
    setImportOpen(false);
    const truncated = importState.matrix.length - (importState.hasHeader ? 1 : 0) > MAX_IMPORT_ROWS;
    toast.success(`Imported ${nextRows.length} rows`, {
      description: truncated ? `Only the first ${MAX_IMPORT_ROWS} rows were kept.` : importState.fileName,
    });
  }

  function setImportOpen(open: boolean) {
    if (!open) setImportState(null);
  }

  function updateRow(id: string, patch: Partial<Record<keyof ColumnMapping, string>>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function removeRow(id: string) {
    setRows((current) => {
      const next = current.filter((row) => row.id !== id);
      if (selectedRowId === id) setSelectedRowId(next[0]?.id ?? null);
      return next;
    });
  }

  function updateSettings(patch: Partial<LabelDesign["settings"]>) {
    setDesign((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  }

  async function runPrint() {
    if (rows.length === 0) {
      toast.error("Import or add rows first");
      return;
    }
    if (!printer) {
      toast.error("Connect a printer first", {
        description: "Labels are sent as raw ZPL over USB or serial. Nothing is sent to the browser print dialog.",
      });
      setPrinterOpen(true);
      return;
    }
    if (!printer.isOpen()) {
      setPrinter(null);
      toast.error("The printer connection was lost", { description: "Connect it again to print this job." });
      setPrinterOpen(true);
      return;
    }

    setBusy("print");
    setProgress(null);
    try {
      const hydrated = await hydrateDesign(design);
      const zpl = buildBatchZpl(hydrated, rows);
      if (!zpl.includes("^XA") || !zpl.includes("^XZ")) {
        throw new Error("The template produced no ZPL format to send");
      }

      const total = new TextEncoder().encode(zpl).length;
      setProgress({ sent: 0, total: total || 1 });
      const result = await printer.write(zpl, (sent, size) => setProgress({ sent, total: size || 1 }));

      toast.success(`Sent ${result.bytes.toLocaleString()} bytes to ${printer.name}`, {
        description: result.savedTo
          ? `${rows.length} rows · ${totalLabels} labels · saved ${result.savedTo}`
          : `${rows.length} rows · ${totalLabels} labels · ${result.chunks} writes · confirm the output at the printer.`,
      });
    } catch (error) {
      if (error instanceof DirectPrintError && error.code === "cancelled") {
        toast.info("Print cancelled");
      } else if (isDisconnectError(error)) {
        setPrinter(null);
        toast.error("The printer disconnected during the job", { description: "Reconnect and print again." });
        setPrinterOpen(true);
      } else {
        toast.error(error instanceof Error ? error.message : "The ZPL could not be sent to the printer");
      }
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  /** Ask the printer for the loaded sticker size and fit the design to it. */
  async function readSize() {
    if (!printer) {
      toast.error("Connect a printer first", { description: "The size is read from the printer over USB or serial." });
      setPrinterOpen(true);
      return;
    }
    if (!printer.isOpen()) {
      setPrinter(null);
      toast.error("The printer connection was lost", { description: "Connect it again, then read the size." });
      setPrinterOpen(true);
      return;
    }

    setBusy("size");
    try {
      const media = await readPrinterMedia(printer);
      // Many printers report the full print head width (about 4 in) instead of the
      // sticker width. Keep the design width in that case; the length is reliable.
      const headWidth = media.widthIn >= 3.9;
      const widthIn = headWidth ? design.widthIn : media.widthIn;
      const widthDots = headWidth ? design.widthDots : media.widthDots;
      const next = await hydrateDesign({
        ...design,
        sizeId: "custom",
        widthIn,
        heightIn: media.heightIn,
        widthDots,
        heightDots: media.labelDots,
        settings: { ...design.settings, dpi: media.dpi },
        elements: fitElements(
          design.elements,
          { width: design.widthDots, height: design.heightDots },
          { width: widthDots, height: media.labelDots },
        ),
      });
      setDesign(next);
      toast.success("Label size read from the printer", {
        description: headWidth
          ? `The printer reported ${media.widthIn} in (its full head width), so the width stays ${widthIn} in. Length ${media.heightIn} in · ${media.dpi} dpi.`
          : `${media.widthIn} × ${media.heightIn} in · ${media.dpi} dpi · ${media.widthDots} × ${media.labelDots} dots.`,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The printer did not answer");
    } finally {
      setBusy(null);
    }
  }

  async function downloadPrn() {
    if (rows.length === 0) {
      toast.error("Import or add rows first");
      return;
    }
    setBusy("prn");
    try {
      const hydrated = await hydrateDesign(design);
      downloadBatchPrn(hydrated, rows);
      toast.success("Downloaded .prn", {
        description: `${rows.length} labels · ${totalLabels} copies · send it to the printer as a raw job.`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function copyZpl() {
    if (rows.length === 0) {
      toast.error("Import or add rows first");
      return;
    }
    setBusy("copy");
    try {
      const hydrated = await hydrateDesign(design);
      await navigator.clipboard.writeText(buildBatchZpl(hydrated, rows));
      toast.success("Batch ZPL copied to clipboard");
    } catch {
      toast.error("Could not access the clipboard");
    } finally {
      setBusy(null);
    }
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      toast.success(`${token} copied`, { description: "Paste it into a text or barcode field in the designer." });
    } catch {
      toast.error("Could not access the clipboard");
    }
  }

  async function saveAsTemplate() {
    try {
      const template = saveLabelTemplate(activeTemplate?.name ?? "My print template", design);
      setTemplates([...builtinTemplates(), ...loadLabelTemplates()]);
      setTemplateId(template.id);
      toast.success("Saved as template", {
        description: "Reuse it from the template list, or edit it in the Label designer.",
      });
    } catch {
      toast.error("Could not save the template");
    }
  }

  const previewRows = rows.slice(0, 60);
  const importPreview = importState
    ? rowsFromMatrix(
        importState.hasHeader ? importState.matrix.slice(0, 7) : importState.matrix.slice(0, 6),
        importState.hasHeader,
        importState.mapping,
      ).slice(0, 5)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importFile(file);
        }}
      />

      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="hidden size-6 shrink-0 place-items-center rounded bg-foreground text-[9px] font-semibold text-background md:grid">
            PRN
          </span>
          <div className="w-[268px] shrink-0">
            <Select value={templateId} onValueChange={(value) => void chooseTemplate(value)}>
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue placeholder="Choose a template" />
              </SelectTrigger>
              <SelectContent className="max-w-[360px]">
                {templates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    <span className="flex items-center gap-2">
                      {template.name}
                      {template.builtin ? (
                        <span className="text-[10px] tracking-wide text-muted-foreground uppercase">built-in</span>
                      ) : null}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="ghost" size="icon" className="size-7" onClick={reloadTemplates} aria-label="Reload templates">
            <RefreshCw className="size-3.5" />
          </Button>
          {activeTemplate && !activeTemplate.builtin ? (
            <Button variant="ghost" size="icon" className="size-7" onClick={removeTemplate} aria-label="Delete template">
              <Trash2 className="size-3.5" />
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => void saveAsTemplate()}>
            Save as template
          </Button>
          <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums xl:inline">
            {design.widthIn} × {design.heightIn} in · {design.widthDots} × {design.heightDots} dots
          </span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5">
            {(["data", "preview"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                aria-pressed={tab === value}
                className={cn(
                  "rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors",
                  tab === value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {value}
              </button>
            ))}
          </div>
          {progress && progress.total > 0 ? (
            <span className="hidden items-center gap-1.5 text-[10px] font-medium text-muted-foreground tabular-nums sm:flex">
              <span className="block h-1 w-16 overflow-hidden rounded-full bg-border">
                <span
                  className="block h-full bg-foreground transition-[width] duration-150"
                  style={{ width: `${Math.min(100, Math.round((progress.sent / progress.total) * 100))}%` }}
                />
              </span>
              {Math.min(100, Math.round((progress.sent / progress.total) * 100))}%
            </span>
          ) : (
            <span className="hidden items-center gap-1.5 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:flex">
              {rows.length} rows · {totalLabels} labels
            </span>
          )}
          <Button variant="outline" size="sm" className="h-8" onClick={() => void copyZpl()} disabled={busy === "copy"}>
            {busy === "copy" ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
            <span className="hidden 2xl:inline">Copy ZPL</span>
          </Button>
          <Button variant="outline" size="sm" className="h-8" onClick={() => void downloadPrn()} disabled={busy === "prn"}>
            {busy === "prn" ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            <span className="hidden 2xl:inline">Download .prn</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 max-w-[190px] gap-1.5"
            onClick={() => setPrinterOpen(true)}
            title={printer ? `${printer.name} · ${printer.detail}` : "Connect a USB or serial printer"}
          >
            <Usb className="size-3.5 shrink-0" />
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                printer?.isOpen() ? "bg-emerald-500" : "bg-muted-foreground/40",
              )}
            />
            <span className="truncate text-[11px]">{printer ? printer.name : "Connect printer"}</span>
          </Button>
          <Button size="sm" className="h-8" onClick={() => void runPrint()} disabled={busy === "print"}>
            {busy === "print" ? <Loader2 className="size-3.5 animate-spin" /> : <Printer className="size-3.5" />}
            <span className="hidden lg:inline">{busy === "print" ? "Sending" : "Print"}</span>
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        <aside className="order-2 flex shrink-0 flex-col border-t border-border bg-background xl:order-1 xl:h-full xl:min-h-0 xl:w-[276px] xl:shrink-0 xl:border-t-0 xl:border-r">
          <PanelHeading trailing={`${rows.length} rows`}>Data source</PanelHeading>
          <div className="space-y-2 p-2.5">
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") fileRef.current?.click();
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void importFile(file);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed border-input bg-muted/30 px-3 py-6 text-center transition-colors hover:border-foreground/30 hover:bg-muted/60",
                dragging && "border-foreground/50 bg-muted/80",
              )}
            >
              <Upload className="size-4 text-muted-foreground" />
              <p className="text-xs font-medium">Drop a CSV here</p>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Barcode · item name · selling price · SKU
                <br />
                Excel: File → Save as → CSV
              </p>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => {
                  const sample = sampleRows();
                  setRows(sample);
                  setSelectedRowId(sample[0]?.id ?? null);
                  setTab("data");
                  toast.info("Sample rows loaded");
                }}
              >
                <Sparkles className="size-3" />
                Sample
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                disabled={rows.length === 0}
                onClick={() => {
                  setRows([]);
                  setSelectedRowId(null);
                }}
              >
                <Trash2 className="size-3" />
                Clear
              </Button>
            </div>
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              Columns are matched automatically. Re-map them in the import dialog before the rows are added.
            </p>
          </div>

          <PanelHeading trailing={activeTemplate?.builtin ? "built-in" : "custom"}>Print settings</PanelHeading>
          <div className="grid grid-cols-2 gap-2 p-2.5">
            <NumberField
              label="Copies (^PQ)"
              value={copies}
              onChange={(value) => updateSettings({ copies: Math.max(1, value) })}
              min={1}
              max={9999}
            />
            <NumberField
              label="Darkness (^MD)"
              value={design.settings.darkness}
              onChange={(darkness) => updateSettings({ darkness })}
              min={-30}
              max={30}
            />
            <NumberField
              label="Speed (^PR)"
              value={design.settings.speed}
              onChange={(speed) => updateSettings({ speed })}
              min={1}
              max={14}
            />
            <div className="space-y-1.5">
              <Label className="text-[11px] text-muted-foreground">Media (^MN)</Label>
              <Select
                value={design.settings.mediaTracking}
                onValueChange={(value) =>
                  updateSettings({ mediaTracking: value as LabelDesign["settings"]["mediaTracking"] })
                }
              >
                <SelectTrigger className="h-7 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="N">Continuous</SelectItem>
                  <SelectItem value="V">Gap / notch</SelectItem>
                  <SelectItem value="W">Web</SelectItem>
                  <SelectItem value="M">Mark</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <PanelHeading>Merge fields</PanelHeading>
          <div className="space-y-1.5 p-2.5">
            {BATCH_FIELDS.map((field) => (
              <button
                key={field.key}
                type="button"
                onClick={() => void copyToken(field.token)}
                className="flex w-full items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5 text-left transition-colors hover:bg-accent"
              >
                <span className="text-[11px] text-muted-foreground">{field.label}</span>
                <span className="font-mono text-[10px]">{field.token}</span>
              </button>
            ))}
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              Put these tokens in any text or barcode field in the Label designer, then save it as a print template.
            </p>
          </div>

          <div className="mt-auto space-y-1.5 border-t border-border p-2.5">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Print route</p>
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              <span className="font-medium text-foreground">Print</span> writes the exact ZPL bytes to a connected
              printer over WebUSB or Web Serial. No print dialog, no PDF.{" "}
              <span className="font-medium text-foreground">.prn</span> is the same job saved for Zebra Setup
              Utilities or a network socket.
            </p>
          </div>
        </aside>

        <section className="relative order-1 flex min-h-[52vh] min-w-0 shrink-0 flex-col overflow-hidden bg-muted/40 xl:order-2 xl:h-auto xl:min-h-0 xl:flex-1 xl:shrink">
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              {tab === "data" ? "Batch rows" : "Label previews"}
            </p>
            <p className="truncate text-[10px] text-muted-foreground">
              {tab === "preview" && rows.length > previewRows.length
                ? `First ${previewRows.length} of ${rows.length} rows · the print job includes all rows`
                : `${rows.length} rows · ${totalLabels} labels queued`}
            </p>
          </div>

          {tab === "data" ? (
            rows.length === 0 ? (
              <div className="grid h-full place-items-center p-6">
                <div className="w-full max-w-md space-y-3">
                  <EmptyState>
                    <p className="text-sm font-medium text-foreground">No rows yet</p>
                    <p className="mt-1 text-xs leading-relaxed">
                      Upload a CSV with barcode, item name, selling price and SKU, or add rows by hand. Each row
                      becomes one label with the template&apos;s tokens filled in.
                    </p>
                  </EmptyState>
                  <div className="flex justify-center gap-2">
                    <Button size="sm" onClick={() => fileRef.current?.click()}>
                      <Upload className="size-3.5" />
                      Upload CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRows([batchRow()]);
                        setTab("data");
                      }}
                    >
                      <Plus className="size-3.5" />
                      Add a row
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[760px] border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-background">
                    <tr className="border-b border-border text-left text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                      <th className="w-10 px-3 py-2 font-medium">#</th>
                      <th className="w-36 px-2 py-2 font-medium">SKU</th>
                      <th className="px-2 py-2 font-medium">Item name</th>
                      <th className="w-48 px-2 py-2 font-medium">Barcode</th>
                      <th className="w-28 px-2 py-2 font-medium">Price</th>
                      <th className="w-10 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const selected = row.id === selectedRow?.id;
                      return (
                        <tr
                          key={row.id}
                          onClick={() => setSelectedRowId(row.id)}
                          className={cn(
                            "border-b border-border/70 transition-colors last:border-b-0",
                            selected ? "bg-background" : "hover:bg-background/60",
                          )}
                        >
                          <td className="px-3 py-1 text-[10px] text-muted-foreground tabular-nums">{index + 1}</td>
                          {(["sku", "itemName", "barcode", "price"] as const).map((key) => (
                            <td key={key} className="px-1 py-0.5">
                              <Input
                                value={row[key]}
                                onFocus={() => setSelectedRowId(row.id)}
                                onChange={(event) => updateRow(row.id, { [key]: event.target.value })}
                                aria-label={`${key} for row ${index + 1}`}
                                className={cn(
                                  "h-7 border-transparent bg-transparent px-1.5 shadow-none hover:border-border focus-visible:border-input",
                                  key === "barcode" && "font-mono",
                                  key === "price" && "text-right tabular-nums",
                                )}
                              />
                            </td>
                          ))}
                          <td className="px-1 py-0.5">
                            <button
                              type="button"
                              aria-label={`Delete row ${index + 1}`}
                              onClick={() => removeRow(row.id)}
                              className="grid size-6 place-items-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="border-t border-border p-2">
                  <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setRows((current) => [...current, batchRow()])}>
                    <Plus className="size-3" />
                    Add row
                  </Button>
                </div>
              </div>
            )
          ) : (
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {rows.length === 0 ? (
                <EmptyState>
                  <p className="text-sm font-medium text-foreground">Nothing to preview</p>
                  <p className="mt-1 text-xs">Add rows to see each label exactly as it will print.</p>
                </EmptyState>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                  {previewRows.map((row, index) => {
                    const merged = mergeDesign(design, row);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => setSelectedRowId(row.id)}
                        className={cn(
                          "flex flex-col items-start gap-2 rounded-lg border bg-background p-3 text-left transition-colors",
                          row.id === selectedRow?.id ? "border-foreground/40" : "border-border hover:border-foreground/25",
                        )}
                      >
                        <div className="flex w-full justify-center rounded-md bg-muted/50 p-3">
                          <LabelPreview
                            design={merged}
                            scale={previewScale(merged, 250, 190)}
                            className="shadow-sm ring-1 ring-black/10"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium">
                            {index + 1}. {row.itemName || "Untitled item"}
                          </p>
                          <p className="truncate font-mono text-[10px] text-muted-foreground">
                            {row.sku || "no SKU"} · {row.price || "no price"}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        <aside className="order-3 flex shrink-0 flex-col border-t border-border bg-background xl:h-full xl:min-h-0 xl:w-[340px] xl:shrink-0 xl:border-t-0 xl:border-l">
          <PanelHeading trailing={selectedIndex >= 0 ? `${selectedIndex + 1} / ${rows.length}` : "—"}>
            Preview
          </PanelHeading>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            <div className="grid place-items-center rounded-md border border-border bg-[radial-gradient(circle,rgba(0,0,0,0.12)_1px,transparent_1px)] bg-[length:12px_12px] p-3">
              <LabelPreview
                design={mergedPreview}
                scale={previewScale(mergedPreview, 292, 250)}
                className="shadow-sm ring-1 ring-black/15"
              />
            </div>
            {selectedRow ? (
              <div className="space-y-2 rounded-md border border-border p-2.5">
                {BATCH_FIELDS.map((field) => (
                  <div key={field.key} className="grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-2">
                    <p className="text-[10px] tracking-[0.1em] text-muted-foreground uppercase">{field.label}</p>
                    <p className="truncate font-mono text-[11px]" title={selectedRow[field.key]}>
                      {selectedRow[field.key] || "—"}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Import rows to preview the merged template. Select any row in the table to inspect its label.
              </p>
            )}

            <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5">
              <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Job</p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <p className="text-muted-foreground">Rows</p>
                <p className="text-right font-mono tabular-nums">{rows.length}</p>
                <p className="text-muted-foreground">Copies each</p>
                <p className="text-right font-mono tabular-nums">{copies}</p>
                <p className="text-muted-foreground">Total labels</p>
                <p className="text-right font-mono tabular-nums">{totalLabels}</p>
                <p className="text-muted-foreground">Size</p>
                <p className="text-right font-mono tabular-nums">
                  {design.widthIn} × {design.heightIn} in
                </p>
                <p className="text-muted-foreground">Resolution</p>
                <p className="text-right font-mono tabular-nums">{design.settings.dpi} dpi</p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                <p className="text-[10px] leading-snug text-muted-foreground">
                  {printer?.read
                    ? "Read the sticker size from the printer."
                    : "USB or serial is needed to read the size."}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 shrink-0 gap-1 px-1.5 text-[10px]"
                  onClick={readSize}
                  disabled={busy !== null || !printer?.read}
                  title="Ask the printer for the loaded label width and length"
                >
                  {busy === "size" ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                  Read size
                </Button>
              </div>
            </div>

            <p className="text-[10px] leading-relaxed text-muted-foreground">
              The printer receives the production ZPL unchanged: ^XA…^XZ, fonts, barcodes, images and printer settings.
              Previews are for layout only; Data Matrix and PDF417 labels print correctly because the printer, not the
              browser, renders them.
            </p>
          </div>
        </aside>
      </div>

      <PrinterDialog
        open={printerOpen}
        onOpenChange={setPrinterOpen}
        printer={printer}
        onConnected={setPrinter}
        onDisconnected={() => setPrinter(null)}
      />

      <Dialog open={importState !== null} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Map columns</DialogTitle>
            <DialogDescription>
              {importState
                ? `${importState.fileName} · ${importState.matrix.length} lines read. Choose which column feeds each label field.`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {importState ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                <div>
                  <p className="text-xs font-medium">First row contains column names</p>
                  <p className="text-[11px] text-muted-foreground">Turn off when the file starts straight with data.</p>
                </div>
                <Switch checked={importState.hasHeader} onCheckedChange={toggleHeader} />
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {BATCH_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">
                      {field.label} <span className="font-mono text-[10px] text-muted-foreground/70">{field.token}</span>
                    </Label>
                    <Select
                      value={String(importState.mapping[field.key])}
                      onValueChange={(value) =>
                        setImportState((current) =>
                          current
                            ? { ...current, mapping: { ...current.mapping, [field.key]: Number(value) } }
                            : current,
                        )
                      }
                    >
                      <SelectTrigger className="h-8 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="-1">Not imported</SelectItem>
                        {importState.headers.map((header, index) => (
                          <SelectItem key={`${header}-${index}`} value={String(index)}>
                            {header}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-md border border-border">
                <p className="border-b border-border bg-muted/40 px-3 py-1.5 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                  Preview
                </p>
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-border text-left text-[10px] text-muted-foreground">
                      {BATCH_FIELDS.map((field) => (
                        <th key={field.key} className="px-2 py-1.5 font-medium">
                          {field.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.map((row) => (
                      <tr key={row.id} className="border-b border-border/60 last:border-b-0">
                        {BATCH_FIELDS.map((field) => (
                          <td key={field.key} className="max-w-[180px] truncate px-2 py-1.5" title={row[field.key]}>
                            {row[field.key] || <span className="text-muted-foreground">—</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Import replaces the current rows. Up to {MAX_IMPORT_ROWS} rows are kept.
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button onClick={confirmImport} disabled={!importState}>
              Import rows
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
