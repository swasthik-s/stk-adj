"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Download, FileUp, Image as ImageIcon, Minus, Plus, Printer, Sparkles, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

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
import LabelTemplateEditor from "@/components/label-template-editor";
import { TemplateLabel } from "@/components/template-label";
import { printDesktopDocument } from "@/lib/desktop-printers";
import { prepareImageFile } from "@/lib/label-image";
import {
  EMPTY_TEMPLATES,
  TEMPLATE_PRESETS,
  presetTemplate,
  saveTemplates,
  starterTemplate,
  subscribeTemplates,
  templateId as newTemplateId,
  templateSnapshot,
} from "@/lib/label-template";
import type { LabelTemplate, TemplatePresetId } from "@/lib/label-template";
import {
  DEFAULT_SHEET_SETTINGS,
  MAX_SHEET_LABELS,
  MAX_SHEET_ROWS,
  SHEET_FIELDS,
  SHEET_GAP_MM,
  SHEET_LAYOUTS,
  LABEL_FONTS,
  expandSheetRows,
  labelFontStack,
  guessSheetMapping,
  looksLikeSheetHeader,
  paginateLabels,
  positionalMapping,
  readDelimited,
  sampleSheetRows,
  sheetCount,
  sheetGeometry,
  sheetRow,
  sheetRowsFromMatrix,
  sheetTemplateCsv,
} from "@/lib/a4-label-sheet";
import type { SheetMapping, SheetRow, SheetSettings } from "@/lib/a4-label-sheet";
import { cn } from "@/lib/utils";

const MM_PX = 96 / 25.4;
const PRINT_WIDTH_MM = 198;
const PRINT_HEIGHT_MM = 285;
const PREVIEW_SCALE = 0.42;

/** True after hydration, so the print portal only exists in the browser. */
function useMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

type ImportState = {
  fileName: string;
  matrix: string[][];
  hasHeader: boolean;
  headers: string[];
  mapping: SheetMapping;
};

function headersFor(matrix: string[][], hasHeader: boolean) {
  const width = matrix.reduce((max, cells) => Math.max(max, cells.length), 0);
  return Array.from({ length: width }, (_, index) =>
    hasHeader ? matrix[0]?.[index]?.trim() || `Column ${index + 1}` : `Column ${index + 1}`,
  );
}

function LabelCard({
  row,
  brand,
  settings,
  scale,
  nameScale,
}: {
  row: SheetRow;
  brand: string;
  settings: SheetSettings;
  scale: number;
  nameScale: number;
}) {
  const name = row.name.trim() || "Item name";
  const base = name.length > 26 ? 11 : name.length > 16 ? 14 : 17;
  const boost = settings.nameSize === "s" ? 0.86 : settings.nameSize === "l" ? 1.14 : 1;
  const nameSize = `${Math.max(6, Math.round(base * nameScale * boost * 10) / 10)}pt`;
  const logoHeight = { s: 4, m: 6, l: 8 }[settings.logoSize] * scale;
  return (
    <div
      className={cn(
        "a4-label",
        !settings.showBorder && "a4-label--plain",
        settings.align === "left" && "a4-label--left",
      )}
      style={{
        gridTemplateRows:
          settings.showPrice || settings.showOrigin
            ? undefined
            : "calc(12mm * var(--k, 1)) minmax(0, 1fr)",
      }}
    >
      <div
        className="a4-label__brand"
        style={
          settings.headerStyle === "light"
            ? {
                background: "transparent",
                color: settings.headerColor,
                borderBottomColor: settings.accentColor,
              }
            : {
                background: settings.headerColor,
                color: settings.headerTextColor,
                borderBottomColor: settings.accentColor,
              }
        }
      >
        {settings.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the logo is a local data URL, not a remote asset
          <img src={settings.logo} alt="" className="a4-label__logo" style={{ maxHeight: `${logoHeight}mm` }} />
        ) : null}
        {settings.showBrand ? <span className="a4-label__brand-text">{brand || "AL MADINA"}</span> : null}
      </div>
      <div
        className="a4-label__main"
        style={{ gridTemplateColumns: settings.showPlu ? undefined : "minmax(0, 1fr)" }}
      >
        <div className="a4-label__cell">
          <p className="a4-label__cap">Product name</p>
          <div className="a4-label__val">
            <span
              className="a4-label__name"
              style={{ fontSize: nameSize, textTransform: settings.uppercaseName ? "uppercase" : "none" }}
            >
              {name}
            </span>
          </div>
        </div>
        {settings.showPlu ? (
          <div className="a4-label__cell">
            <p className="a4-label__cap">PLU no.</p>
            <div className="a4-label__val">
              <span className="a4-label__plu">{row.plu.trim() || "—"}</span>
            </div>
          </div>
        ) : null}
      </div>
      {settings.showPrice || settings.showOrigin ? (
        <div
          className="a4-label__foot"
          style={{ gridTemplateColumns: settings.showPrice && settings.showOrigin ? undefined : "minmax(0, 1fr)" }}
        >
          {settings.showPrice ? (
            <div className="a4-label__cell">
              <p className="a4-label__cap">Price</p>
              <div className="a4-label__val">
                <span className="a4-label__price">{row.price.trim() || "—"}</span>
              </div>
            </div>
          ) : null}
          {settings.showOrigin ? (
            <div className="a4-label__cell">
              <p className="a4-label__cap">Origin</p>
              <div className="a4-label__val">
                <span className="a4-label__origin">{row.origin.trim() || "—"}</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SheetPage({
  labels,
  brand,
  settings,
  geometry,
  template,
}: {
  labels: SheetRow[];
  brand: string;
  settings: SheetSettings;
  geometry: ReturnType<typeof sheetGeometry>;
  template: LabelTemplate | null;
}) {
  const blanks = Math.max(0, geometry.layout.count - labels.length);
  const nameScale = Math.min(geometry.scale, geometry.labelWidth / 96);
  const sheetStyle = {
    gridTemplateColumns: `repeat(${geometry.layout.columns}, ${geometry.labelWidth}mm)`,
    gridAutoRows: `${geometry.labelHeight}mm`,
    gap: `${SHEET_GAP_MM}mm`,
    fontFamily: labelFontStack(settings.font),
    "--k": geometry.scale,
    "--lw": `${geometry.labelWidth}mm`,
  } as CSSProperties;
  return (
    <div className="a4-sheet" style={sheetStyle}>
      {labels.map((row, index) =>
        template ? (
          <TemplateLabel
            key={`${row.id}-${index}`}
            template={template}
            row={row}
            brand={brand}
            width={geometry.labelWidth}
            height={geometry.labelHeight}
          />
        ) : settings.design === "market" ? (
          <MarketLabel
            key={`${row.id}-${index}`}
            row={row}
            brand={brand}
            settings={settings}
            scale={geometry.scale}
            nameScale={nameScale}
          />
        ) : (
          <LabelCard
            key={`${row.id}-${index}`}
            row={row}
            brand={brand}
            settings={settings}
            scale={geometry.scale}
            nameScale={nameScale}
          />
        ),
      )}
      {Array.from({ length: blanks }).map((_, index) => (
        <div key={`blank-${index}`} className="a4-label a4-label--blank" />
      ))}
    </div>
  );
}

function splitPrice(value: string) {
  const text = value.trim();
  const match = text.match(/^(.*?)(\s*\/\s*[A-Za-z]+)?$/);
  return {
    amount: (match?.[1] ?? text).trim() || "—",
    unit: (match?.[2] ?? "").trim(),
  };
}

function MarketLabel({
  row,
  brand,
  settings,
  scale,
  nameScale,
}: {
  row: SheetRow;
  brand: string;
  settings: SheetSettings;
  scale: number;
  nameScale: number;
}) {
  const name = row.name.trim() || "Product name";
  const base = name.length > 26 ? 15 : name.length > 16 ? 18 : 22;
  const boost = settings.nameSize === "s" ? 0.86 : settings.nameSize === "l" ? 1.14 : 1;
  const nameSize = `${Math.max(7, Math.round(base * nameScale * boost * 10) / 10)}pt`;
  const logoHeight = { s: 6, m: 7.5, l: 9 }[settings.logoSize] * scale;
  const price = splitPrice(row.price);
  const style = {
    "--mk": scale,
    "--frame": settings.frameColor,
  } as CSSProperties;

  return (
    <div className="a4-market" style={style}>
      <div className="a4-market__head">
        {settings.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the logo is a local data URL, not a remote asset
          <img src={settings.logo} alt="" className="a4-market__logo" style={{ maxHeight: `${logoHeight}mm` }} />
        ) : null}
        <div style={{ minWidth: 0 }}>
          {settings.showBrand ? (
            <p className="a4-market__brand" style={{ color: settings.brandColor }}>
              {brand || "AL MADINA"}
            </p>
          ) : null}
          {settings.tagline.trim() ? <p className="a4-market__tagline">{settings.tagline}</p> : null}
        </div>
      </div>
      <div className="a4-market__body">
        <p
          className="a4-market__name"
          style={{
            fontSize: nameSize,
            textTransform: settings.uppercaseName ? "uppercase" : "none",
          }}
        >
          {name}
        </p>
        {settings.showPlu ? (
          <div className="a4-market__plu">
            <span className="a4-market__plu-cap">PLU</span>
            <span className="a4-market__plu-val">{row.plu.trim() || "—"}</span>
          </div>
        ) : null}
      </div>
      {settings.showPrice ? (
        <div className="a4-market__foot">
          <span className="a4-market__cur">{settings.currency.trim() || "AED"}</span>
          <span className="a4-market__rule" />
          <span className="a4-market__amount" style={{ color: settings.priceColor }}>
            {price.amount}
          </span>
          {price.unit ? <span className="a4-market__unit">{price.unit}</span> : null}
        </div>
      ) : null}
      {settings.showOrigin && row.origin.trim() ? (
        <p className="a4-market__origin">Origin: {row.origin.trim()}</p>
      ) : null}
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

function downloadTemplate() {
  const blob = new Blob([sheetTemplateCsv()], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "a4-label-template.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function A4LabelSheetWorkspace() {
  const [brand, setBrand] = useState("AL MADINA");
  const [rows, setRows] = useState<SheetRow[]>([]);
  const [settings, setSettings] = useState<SheetSettings>(DEFAULT_SHEET_SETTINGS);
  const [tab, setTab] = useState<"studio" | "print" | "rows">("print");
  const [zoom, setZoom] = useState(PREVIEW_SCALE);
  const [panning, setPanning] = useState(false);
  const templates = useSyncExternalStore(subscribeTemplates, templateSnapshot, () => EMPTY_TEMPLATES);
  const [templateId, setTemplateId] = useState("");
  const [designDraft, setDesignDraft] = useState<LabelTemplate | null>(null);
  const [designDirty, setDesignDirty] = useState(false);
  const [presetPick, setPresetPick] = useState("");
  const [dragging, setDragging] = useState(false);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const mounted = useMounted();
  const fileRef = useRef<HTMLInputElement>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const geometry = useMemo(() => sheetGeometry(settings), [settings]);
  const perSheet = geometry.layout.count;
  const copies = Math.min(20, Math.max(1, settings.sheetCopies));
  const labels = useMemo(() => expandSheetRows(rows), [rows]);
  const pages = useMemo(() => paginateLabels(labels, perSheet), [labels, perSheet]);
  const sample = useMemo(() => sampleSheetRows(), []);
  const samplePages = useMemo(() => paginateLabels(sample, perSheet), [sample, perSheet]);
  const printPages = useMemo(
    () => pages.flatMap((page) => Array.from({ length: copies }, () => page)),
    [pages, copies],
  );
  const activeTemplate = templates.find((entry) => entry.id === templateId) ?? null;
  /** The edited design wins over a saved template that was picked but not opened. */
  const sheetTemplate = designDraft ?? activeTemplate;

  const previewPages = labels.length > 0 ? pages : samplePages;
  const totalLabels = labels.length;
  const totalSheets = pages.length * copies;
  const quantity = rows.reduce((sum, row) => sum + row.qty, 0);

  async function importFile(file: File) {
    try {
      const text = await file.text();
      const matrix = readDelimited(text);
      if (matrix.length === 0) {
        toast.error("That file has no rows");
        return;
      }
      const hasHeader = looksLikeSheetHeader(matrix[0]);
      const width = matrix.reduce((max, cells) => Math.max(max, cells.length), 0);
      setImportState({
        fileName: file.name,
        matrix,
        hasHeader,
        headers: headersFor(matrix, hasHeader),
        mapping: hasHeader ? guessSheetMapping(matrix[0]) : positionalMapping(width),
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
            headers: headersFor(current.matrix, hasHeader),
            mapping: hasHeader ? guessSheetMapping(current.matrix[0]) : positionalMapping(current.headers.length),
          }
        : current,
    );
  }

  function confirmImport() {
    if (!importState) return;
    const next = sheetRowsFromMatrix(importState.matrix, importState.hasHeader, importState.mapping);
    if (next.length === 0) {
      toast.error("No rows matched the selected columns");
      return;
    }
    setRows(next);
    setTab("rows");
    setImportState(null);
    const kept = expandSheetRows(next).length;
    const sheets = sheetCount(kept, perSheet);
    toast.success(`Imported ${next.length} rows`, {
      description: `${kept} labels · ${sheets} A4 ${sheets === 1 ? "sheet" : "sheets"}`,
    });
  }

  function updateRow(id: string, patch: Partial<Omit<SheetRow, "id">>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function updateSettings(patch: Partial<SheetSettings>) {
    setSettings((current) => ({ ...current, ...patch }));
  }

  /** Scale a design so its content fills one label cell of the sheet. */
  function matchCell(template: LabelTemplate): LabelTemplate {
    if (template.width === geometry.labelWidth && template.height === geometry.labelHeight) return template;
    const sx = geometry.labelWidth / template.width;
    const sy = geometry.labelHeight / template.height;
    const unit = Math.min(sx, sy);
    const scale = (value: number, factor: number) => Math.round(value * factor * 10) / 10;
    return {
      ...template,
      width: geometry.labelWidth,
      height: geometry.labelHeight,
      elements: template.elements.map((element) => ({
        ...element,
        x: scale(element.x, sx),
        y: scale(element.y, sy),
        w: scale(element.w, sx),
        h: scale(element.h, sy),
        fontSize: scale(element.fontSize, unit),
        borderWidth: scale(element.borderWidth, unit),
        radius: scale(element.radius, unit),
      })),
    };
  }

  /** Open the Design tab with a canvas the size of one sheet label. */
  function openDesign() {
    setTab("studio");
    if (designDraft) return;
    const base = activeTemplate
      ? structuredClone(activeTemplate)
      : presetTemplate(
          geometry.layout.columns >= 3 ? "roastery" : "vegetable",
          geometry.labelWidth,
          geometry.labelHeight,
        );
    setDesignDraft(matchCell(base));
    setDesignDirty(false);
  }

  function updateDesign(updater: (template: LabelTemplate) => LabelTemplate) {
    setDesignDraft((current) => (current ? updater(current) : current));
    setDesignDirty(true);
  }

  function saveDesign() {
    if (!designDraft) return;
    const name = designDraft.name.trim() || "A4 label";
    const next: LabelTemplate = { ...designDraft, name, updatedAt: Date.now() };
    const list = templates.some((entry) => entry.id === next.id)
      ? templates.map((entry) => (entry.id === next.id ? next : entry))
      : [...templates, next];
    try {
      saveTemplates(list);
    } catch {
      toast.error("Template could not be saved", {
        description: "Browser storage is full. Remove a logo or an old template.",
      });
      return;
    }
    setDesignDraft(next);
    setTemplateId(next.id);
    setDesignDirty(false);
    toast.success("Template saved for the sheet", {
      description: `${name} · ${next.width} × ${next.height} mm`,
    });
  }

  function loadDesign(id: string) {
    const template = templates.find((entry) => entry.id === id);
    if (!template) return;
    setDesignDraft(matchCell(structuredClone(template)));
    setTemplateId(template.id);
    setDesignDirty(false);
  }

  function newDesign(sizeId: string) {
    setDesignDraft(matchCell(starterTemplate(sizeId, "A4 label")));
    setTemplateId("");
    setDesignDirty(false);
  }

  /** Start a new design from a built-in style, at the A4 grid made for it. */
  function newPresetDesign(presetId: TemplatePresetId) {
    setPresetPick("");
    const preset = TEMPLATE_PRESETS.find((entry) => entry.id === presetId);
    const nextSettings = preset ? { ...settings, layout: preset.layout } : settings;
    if (nextSettings !== settings) setSettings(nextSettings);
    const cell = sheetGeometry(nextSettings);
    setDesignDraft(presetTemplate(presetId, cell.labelWidth, cell.labelHeight));
    setTemplateId("");
    setDesignDirty(true);
  }

  function duplicateDesign() {
    if (!designDraft) return;
    setDesignDraft({
      ...structuredClone(designDraft),
      id: newTemplateId(),
      name: `${designDraft.name.trim() || "Template"} copy`,
      updatedAt: Date.now(),
    });
    setTemplateId("");
    setDesignDirty(true);
  }

  function deleteDesign() {
    if (!templateId) return;
    const list = templates.filter((entry) => entry.id !== templateId);
    try {
      saveTemplates(list);
    } catch {
      toast.error("The saved list could not be changed");
      return;
    }
    setTemplateId("");
    setDesignDirty(true);
    toast.success("Saved template deleted", { description: "The design stays on the canvas." });
  }

  function zoomBy(delta: number) {
    setZoom((current) => Math.min(1.5, Math.max(0.2, Math.round((current + delta) * 100) / 100)));
  }

  function startPan(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button") || target.closest("input") || target.closest("select")) return;
    const element = previewRef.current;
    if (!element) return;
    panRef.current = {
      x: event.clientX,
      y: event.clientY,
      left: element.scrollLeft,
      top: element.scrollTop,
    };
    setPanning(true);
    window.addEventListener("mousemove", movePan);
    window.addEventListener("mouseup", endPan);
  }

  function movePan(event: MouseEvent) {
    const element = previewRef.current;
    const start = panRef.current;
    if (!element || !start) return;
    element.scrollLeft = start.left - (event.clientX - start.x);
    element.scrollTop = start.top - (event.clientY - start.y);
  }

  function endPan() {
    panRef.current = null;
    setPanning(false);
    window.removeEventListener("mousemove", movePan);
    window.removeEventListener("mouseup", endPan);
  }

  async function importLogo(file: File) {
    try {
      const prepared = await prepareImageFile(file);
      updateSettings({ logo: prepared.src });
      toast.success("Logo added to the label header", { description: prepared.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be read");
    }
  }

  function removeRow(id: string) {
    setRows((current) => current.filter((row) => row.id !== id));
  }

  async function printSheet() {
    if (totalLabels === 0) {
      toast.error("Add rows before printing");
      return;
    }
    try {
      // The desktop app shows the Windows print dialog; a browser tab prints the page.
      if (!(await printDesktopDocument())) window.print();
    } catch (error) {
      toast.error("The sheet could not be printed", {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  const importPreview = importState
    ? sheetRowsFromMatrix(
        importState.hasHeader ? importState.matrix.slice(0, 5) : importState.matrix.slice(0, 4),
        importState.hasHeader,
        importState.mapping,
      ).slice(0, 4)
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <input
        ref={logoRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importLogo(file);
        }}
      />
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
          <div className="flex h-8 items-center gap-1.5 rounded-md border border-input px-2">
            <span className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Brand</span>
            <input
              value={brand}
              onChange={(event) => setBrand(event.target.value.slice(0, 32))}
              aria-label="Brand name on the label header"
              className="w-36 border-0 bg-transparent text-xs font-semibold uppercase tracking-[0.12em] outline-none"
              placeholder="AL MADINA"
            />
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5">
            {(["studio", "print", "rows"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => (value === "studio" ? openDesign() : setTab(value))}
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
          <Button size="sm" className="h-8" onClick={printSheet} disabled={totalLabels === 0}>
            <Printer className="size-3.5" />
            <span className="hidden lg:inline">Print A4 sheet</span>
          </Button>
        </div>
      </div>

      {tab === "studio" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
            <p className="truncate text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              Design
            </p>
            <p className="hidden truncate text-[10px] text-muted-foreground sm:block">
              One label cell · {geometry.labelWidth} × {geometry.labelHeight} mm · {perSheet} per A4 sheet
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <Select value={presetPick} onValueChange={(value) => newPresetDesign(value as TemplatePresetId)}>
                <SelectTrigger className="h-7 w-36 text-[11px]" aria-label="Start a design from a preset">
                  <SelectValue placeholder="Start from preset" />
                </SelectTrigger>
                <SelectContent>
                  {TEMPLATE_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                disabled={!designDraft}
                onClick={() => updateDesign((current) => matchCell(current))}
              >
                Match sheet cell
              </Button>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            {designDraft ? (
              <LabelTemplateEditor
                key={designDraft.id}
                draft={designDraft}
                savedId={templateId}
                templates={templates}
                dirty={designDirty}
                brand={brand}
                row={{
                  name: rows[0]?.name || "CASHEW NUTS W320",
                  plu: rows[0]?.plu || "5421",
                  price: rows[0]?.price || "49.90/KG",
                  origin: rows[0]?.origin || "India",
                }}
                onUpdate={updateDesign}
                onLoadSaved={loadDesign}
                onSave={saveDesign}
                onNew={newDesign}
                onDuplicate={duplicateDesign}
                onDeleteSaved={deleteDesign}
              />
            ) : null}
          </div>
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        <aside className="order-2 flex shrink-0 flex-col border-t border-border bg-background xl:order-1 xl:h-full xl:min-h-0 xl:w-[280px] xl:shrink-0 xl:border-t-0 xl:border-r">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Data</p>
            <span className="text-[10px] text-muted-foreground">{rows.length} rows</span>
          </div>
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
              <FileUp className="size-4 text-muted-foreground" />
              <p className="text-xs font-medium">Drop a CSV or TXT here</p>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Product name · PLU no. · price · origin
                <br />
                Quantity is optional. Excel: Save as → CSV
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => {
                  setRows(sampleSheetRows());
                  setTab("rows");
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
                onClick={() => {
                  setRows([sheetRow()]);
                  setTab("rows");
                }}
              >
                <Plus className="size-3" />
                Blank row
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={downloadTemplate}>
                <Download className="size-3" />
                CSV template
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-[11px] text-destructive hover:text-destructive"
                disabled={rows.length === 0}
                onClick={() => setRows([])}
              >
                <Trash2 className="size-3" />
                Clear
              </Button>
            </div>
          </div>

          <div className="mt-auto space-y-1.5 border-t border-border p-2.5">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Sheet</p>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
              <p className="text-muted-foreground">Paper</p>
              <p className="text-right font-mono tabular-nums">A4</p>
              <p className="text-muted-foreground">Labels</p>
              <p className="text-right font-mono tabular-nums">{perSheet} per sheet</p>
              <p className="text-muted-foreground">Grid</p>
              <p className="text-right font-mono tabular-nums">{geometry.layout.label}</p>
              <p className="text-muted-foreground">Copies</p>
              <p className="text-right font-mono tabular-nums">×{copies}</p>
              <p className="text-muted-foreground">Printable</p>
              <p className="text-right font-mono tabular-nums">198 × 285 mm</p>
              <p className="text-muted-foreground">Quantities</p>
              <p className="text-right font-mono tabular-nums">{quantity}</p>
            </div>
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              Print opens the system print dialog. Choose A4 paper, 100% scale and no margins.
            </p>
          </div>
        </aside>

        <section className="order-1 flex min-h-[52vh] min-w-0 shrink-0 flex-col overflow-hidden bg-muted/40 xl:order-2 xl:h-auto xl:min-h-0 xl:flex-1 xl:shrink">
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3">
            <p className="truncate text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              {tab === "print" ? (labels.length > 0 ? "A4 sheets" : "Sample preview") : "Rows"}
            </p>
            <p className="truncate text-[10px] text-muted-foreground">
              {tab === "print"
                ? labels.length > 0
                  ? `Sheet 1–${previewPages.length} · ${totalLabels} labels · ${perSheet} cells on every page`
                  : "Add data to replace this sample"
                : `${rows.length} rows · ${totalLabels} labels`}
            </p>
          </div>

          {tab === "print" ? (
            <div
              ref={previewRef}
              onMouseDown={startPan}
              className={cn("min-h-0 flex-1 overflow-auto p-5", panning ? "cursor-grabbing select-none" : "cursor-grab")}
            >
              <div className="flex flex-wrap justify-center gap-6">
                {previewPages.map((pageLabels, index) => (
                  <div key={index} className="space-y-2">
                    <div
                      className="relative overflow-hidden rounded-[3px] bg-white shadow-[0_2px_18px_rgba(0,0,0,0.16)] ring-1 ring-black/10"
                      style={{
                        width: PRINT_WIDTH_MM * MM_PX * zoom,
                        height: PRINT_HEIGHT_MM * MM_PX * zoom,
                      }}
                    >
                      <div
                        className="absolute left-0 top-0 origin-top-left"
                        style={{ transform: `scale(${zoom})` }}
                      >
                        <SheetPage
                          labels={pageLabels}
                          brand={brand}
                          settings={settings}
                          geometry={geometry}
                          template={sheetTemplate}
                        />
                      </div>
                    </div>
                    <p className="text-center text-[10px] font-medium text-muted-foreground">
                      Sheet {index + 1} of {previewPages.length}
                      {labels.length > 0 ? "" : " · sample"}
                    </p>
                  </div>
                ))}
              </div>

              <div className="pointer-events-none sticky bottom-0 z-10 flex justify-center pt-4">
                <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-border bg-background/95 px-1.5 py-1 shadow-lg backdrop-blur">
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => zoomBy(-0.1)} aria-label="Zoom out">
                    <Minus className="size-3.5" />
                  </Button>
                  <button
                    type="button"
                    onClick={() => setZoom(PREVIEW_SCALE)}
                    title="Reset to fit"
                    className="min-w-12 rounded px-1 text-[11px] font-medium text-muted-foreground tabular-nums hover:text-foreground"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => zoomBy(0.1)} aria-label="Zoom in">
                    <Plus className="size-3.5" />
                  </Button>
                  <span className="mx-1 h-4 w-px bg-border" />
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => setZoom(PREVIEW_SCALE)}>
                    Fit
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              {rows.length === 0 ? (
                <div className="grid h-full place-items-center p-6">
                  <div className="max-w-sm space-y-3 text-center">
                    <div className="mx-auto grid size-10 place-items-center rounded-full border border-border bg-background">
                      <FileUp className="size-4 text-muted-foreground" />
                    </div>
                    <p className="text-sm font-medium">No rows yet</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Upload a CSV or TXT with product name, PLU number and price. Each row becomes one shelf label
                      and the sheet fills six labels per A4 page.
                    </p>
                    <div className="flex justify-center gap-2">
                      <Button size="sm" onClick={() => fileRef.current?.click()}>
                        <Upload className="size-3.5" />
                        Upload CSV
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setRows([sheetRow()])}>
                        <Plus className="size-3.5" />
                        Add a row
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="min-w-0 overflow-auto">
                  <table className="w-full min-w-[760px] border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-background">
                      <tr className="border-b border-border text-left text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                        <th className="w-10 px-3 py-2 font-medium">#</th>
                        <th className="px-2 py-2 font-medium">Product name</th>
                        <th className="w-28 px-2 py-2 font-medium">PLU no.</th>
                        <th className="w-32 px-2 py-2 font-medium">Price</th>
                        <th className="w-32 px-2 py-2 font-medium">Origin</th>
                        <th className="w-16 px-2 py-2 font-medium">Qty</th>
                        <th className="w-10 px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={row.id} className="border-b border-border/70 last:border-b-0 hover:bg-background/60">
                          <td className="px-3 py-1 text-[10px] text-muted-foreground tabular-nums">{index + 1}</td>
                          {(["name", "plu", "price", "origin"] as const).map((key) => (
                            <td key={key} className="px-1 py-0.5">
                              <Input
                                value={row[key]}
                                onChange={(event) => updateRow(row.id, { [key]: event.target.value })}
                                aria-label={`${key} for row ${index + 1}`}
                                className={cn(
                                  "h-7 border-transparent bg-transparent px-1.5 shadow-none hover:border-border focus-visible:border-input",
                                  key === "name" && "font-medium uppercase",
                                  (key === "plu" || key === "price") && "tabular-nums",
                                )}
                              />
                            </td>
                          ))}
                          <td className="px-1 py-0.5">
                            <Input
                              type="number"
                              min={1}
                              max={MAX_SHEET_LABELS}
                              value={row.qty}
                              onChange={(event) =>
                                updateRow(row.id, {
                                  qty: Math.min(MAX_SHEET_LABELS, Math.max(1, Number.parseInt(event.target.value, 10) || 1)),
                                })
                              }
                              aria-label={`Quantity for row ${index + 1}`}
                              className="h-7 border-transparent bg-transparent px-1.5 text-right tabular-nums shadow-none hover:border-border focus-visible:border-input"
                            />
                          </td>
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
                      ))}
                    </tbody>
                  </table>
                  <div className="flex items-center justify-between gap-2 border-t border-border p-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => setRows((current) => [...current, sheetRow()])}
                    >
                      <Plus className="size-3" />
                      Add row
                    </Button>
                    <p className="px-1 text-[10px] text-muted-foreground">
                      Up to {MAX_SHEET_ROWS} rows · {MAX_SHEET_LABELS} labels
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <aside className="order-3 flex shrink-0 flex-col border-t border-border bg-background xl:h-full xl:min-h-0 xl:w-[268px] xl:shrink-0 xl:border-t-0 xl:border-l">
          <PanelHeading trailing="A4">Designer</PanelHeading>
          <div className="space-y-3 overflow-y-auto p-2.5">
            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Label style</p>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: "classic", label: "Classic" },
                  { id: "market", label: "Market" },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() =>
                      updateSettings(option.id === "market" ? { design: "market", layout: "3x3" } : { design: "classic" })
                    }
                    aria-pressed={settings.design === option.id}
                    className={cn(
                      "rounded-md border px-2 py-1.5 text-left transition-colors",
                      settings.design === option.id
                        ? "border-foreground/70 bg-accent"
                        : "border-border hover:border-foreground/25 hover:bg-accent/60",
                    )}
                  >
                    <span className="block text-[11px] font-semibold">{option.label}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {option.id === "market" ? "Green frame" : "Caption strips"}
                    </span>
                  </button>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Market fits best at 3 × 3. It shows the brand, PLU box and price band.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Saved template</p>
              <Select
                value={templateId || "none"}
                onValueChange={(value) => {
                  const id = value === "none" ? "" : value;
                  const template = templates.find((entry) => entry.id === id);
                  setTemplateId(id);
                  setDesignDraft(template ? matchCell(structuredClone(template)) : null);
                  setDesignDirty(false);
                }}
              >
                <SelectTrigger className="h-7 w-full text-[11px]" aria-label="Print with a saved template">
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None - use label style</SelectItem>
                  {templates.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                {templates.length > 0
                  ? "A saved template replaces the label style above. Edit it in the Studio tab."
                  : "No saved templates yet. Build one in the Studio tab."}
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Logo</p>
              <div className="flex items-center gap-2">
                <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-white">
                  {settings.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the logo is a local data URL, not a remote asset
                    <img src={settings.logo} alt="Label logo" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <ImageIcon className="size-4 text-muted-foreground" />
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  onClick={() => logoRef.current?.click()}
                >
                  <Upload className="size-3" />
                  {settings.logo ? "Replace" : "Upload logo"}
                </Button>
                {settings.logo ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-1.5 text-[11px] text-destructive hover:text-destructive"
                    onClick={() => updateSettings({ logo: null })}
                    aria-label="Remove logo"
                  >
                    <Trash2 className="size-3" />
                  </Button>
                ) : null}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(["s", "m", "l"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => updateSettings({ logoSize: value })}
                    aria-pressed={settings.logoSize === value}
                    aria-label={`Logo size ${value.toUpperCase()}`}
                    className={cn(
                      "rounded-md border py-1 text-[11px] font-semibold uppercase transition-colors",
                      settings.logoSize === value
                        ? "border-foreground/70 bg-accent"
                        : "border-border text-muted-foreground hover:bg-accent/60",
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
                <span className="text-[11px] font-medium">Brand name</span>
                <Switch
                  checked={settings.showBrand}
                  onCheckedChange={(checked) => updateSettings({ showBrand: checked })}
                  aria-label="Show brand name"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                {settings.design === "market" ? "Market colors" : "Colors"}
              </p>
              {(settings.design === "market"
                ? [
                    { key: "frameColor" as const, label: "Frame" },
                    { key: "brandColor" as const, label: "Brand" },
                    { key: "priceColor" as const, label: "Price" },
                  ]
                : [
                    { key: "headerColor" as const, label: "Header" },
                    { key: "headerTextColor" as const, label: "Header text" },
                    { key: "accentColor" as const, label: "Accent line" },
                  ]
              ).map((color) => (
                <div
                  key={color.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1"
                >
                  <span className="text-[11px] font-medium">{color.label}</span>
                  <input
                    type="color"
                    value={settings[color.key]}
                    onChange={(event) => updateSettings({ [color.key]: event.target.value })}
                    aria-label={color.label}
                    className="h-6 w-9 cursor-pointer rounded border border-border bg-transparent p-0"
                  />
                </div>
              ))}
              {settings.design === "classic" ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
                  <span className="text-[11px] font-medium">Cut border</span>
                  <Switch
                    checked={settings.showBorder}
                    onCheckedChange={(checked) => updateSettings({ showBorder: checked })}
                    aria-label="Show label border"
                  />
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1">
                    <span className="text-[11px] font-medium">Currency</span>
                    <Input
                      value={settings.currency}
                      maxLength={8}
                      onChange={(event) => updateSettings({ currency: event.target.value })}
                      aria-label="Price currency"
                      className="h-6 w-20 text-[11px]"
                    />
                  </div>
                  <div className="space-y-1 rounded-md border border-border px-2 py-1.5">
                    <span className="text-[11px] font-medium">Tagline</span>
                    <Input
                      value={settings.tagline}
                      maxLength={40}
                      onChange={(event) => updateSettings({ tagline: event.target.value })}
                      aria-label="Brand tagline"
                      placeholder="Trusted Market Since 1971"
                      className="h-6 text-[11px]"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Font</p>
              <Select value={settings.font} onValueChange={(value) => updateSettings({ font: value })}>
                <SelectTrigger className="h-7 w-full text-xs" aria-label="Label font">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LABEL_FONTS.map((font) => (
                    <SelectItem key={font.id} value={font.id}>
                      {font.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
                <span className="text-[11px] font-medium">Uppercase names</span>
                <Switch
                  checked={settings.uppercaseName}
                  onCheckedChange={(checked) => updateSettings({ uppercaseName: checked })}
                  aria-label="Uppercase product names"
                />
              </div>
            </div>

            {settings.design === "classic" ? (
            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Header style</p>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: "solid", label: "Solid" },
                  { id: "light", label: "Light" },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => updateSettings({ headerStyle: option.id })}
                    aria-pressed={settings.headerStyle === option.id}
                    className={cn(
                      "rounded-md border py-1.5 text-[11px] font-semibold transition-colors",
                      settings.headerStyle === option.id
                        ? "border-foreground/70 bg-accent"
                        : "border-border text-muted-foreground hover:bg-accent/60",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Text align</p>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: "left", label: "Left" },
                  { id: "center", label: "Center" },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => updateSettings({ align: option.id })}
                    aria-pressed={settings.align === option.id}
                    className={cn(
                      "rounded-md border py-1.5 text-[11px] font-semibold transition-colors",
                      settings.align === option.id
                        ? "border-foreground/70 bg-accent"
                        : "border-border text-muted-foreground hover:bg-accent/60",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            ) : null}

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Labels per sheet</p>
              <div className="grid grid-cols-2 gap-1.5">
                {SHEET_LAYOUTS.map((layout) => (
                  <button
                    key={layout.id}
                    type="button"
                    onClick={() => updateSettings({ layout: layout.id })}
                    aria-pressed={settings.layout === layout.id}
                    className={cn(
                      "rounded-md border px-2 py-1.5 text-left transition-colors",
                      settings.layout === layout.id
                        ? "border-foreground/70 bg-accent"
                        : "border-border hover:border-foreground/25 hover:bg-accent/60",
                    )}
                  >
                    <span className="block text-[11px] font-semibold">{layout.label}</span>
                    <span className="block text-[10px] text-muted-foreground">{layout.count} per sheet</span>
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground tabular-nums">
                Each label {geometry.labelWidth} × {geometry.labelHeight} mm
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Fields</p>
              {[
                { key: "showPlu" as const, label: "PLU number" },
                { key: "showPrice" as const, label: "Price" },
                { key: "showOrigin" as const, label: "Origin" },
              ].map((field) => (
                <div key={field.key} className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
                  <span className="text-[11px] font-medium">{field.label}</span>
                  <Switch
                    checked={settings[field.key]}
                    onCheckedChange={(checked) => updateSettings({ [field.key]: checked })}
                    aria-label={`Show ${field.label}`}
                  />
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">Product name size</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(["s", "m", "l"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => updateSettings({ nameSize: value })}
                    aria-pressed={settings.nameSize === value}
                    className={cn(
                      "rounded-md border py-1.5 text-[11px] font-semibold uppercase transition-colors",
                      settings.nameSize === value
                        ? "border-foreground/70 bg-accent"
                        : "border-border text-muted-foreground hover:bg-accent/60",
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                Copies of each sheet
              </Label>
              <Input
                type="number"
                min={1}
                max={20}
                value={settings.sheetCopies}
                onChange={(event) =>
                  updateSettings({ sheetCopies: Math.min(20, Math.max(1, Number.parseInt(event.target.value, 10) || 1)) })
                }
                className="h-7 text-xs tabular-nums"
                aria-label="Copies of each sheet"
              />
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Each sheet prints this many times. Use the Qty column to print more of one product.
              </p>
            </div>

            <div className="space-y-1 rounded-md border border-border bg-muted/30 p-2.5">
              <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Job</p>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                <p className="text-muted-foreground">Labels</p>
                <p className="text-right font-mono tabular-nums">{totalLabels}</p>
                <p className="text-muted-foreground">Label sheets</p>
                <p className="text-right font-mono tabular-nums">{pages.length}</p>
                <p className="text-muted-foreground">Printed pages</p>
                <p className="text-right font-mono tabular-nums">{totalSheets}</p>
                <p className="text-muted-foreground">Per sheet</p>
                <p className="text-right font-mono tabular-nums">{perSheet}</p>
              </div>
            </div>
          </div>
        </aside>
      </div>
      )}

      {mounted
        ? createPortal(
            <div className="a4-print-root">
              {printPages.map((pageLabels, index) => (
                <SheetPage
                  key={index}
                  labels={pageLabels}
                  brand={brand}
                  settings={settings}
                  geometry={geometry}
                  template={sheetTemplate}
                />
              ))}
            </div>,
            document.body,
          )
        : null}

      <Dialog open={importState !== null} onOpenChange={(open) => !open && setImportState(null)}>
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
                {SHEET_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">{field.label}</Label>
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
                        {field.key !== "qty" ? <SelectItem value="-1">Not imported</SelectItem> : null}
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
                      {SHEET_FIELDS.map((field) => (
                        <th key={field.key} className="px-2 py-1.5 font-medium">
                          {field.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.map((row) => (
                      <tr key={row.id} className="border-b border-border/60 last:border-b-0">
                        {SHEET_FIELDS.map((field) => (
                          <td key={field.key} className="max-w-[180px] truncate px-2 py-1.5">
                            {field.key === "qty" ? row.qty : row[field.key] || <span className="text-muted-foreground">—</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Import replaces the current rows. Up to {MAX_SHEET_ROWS} rows are kept.
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImportState(null)}>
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
