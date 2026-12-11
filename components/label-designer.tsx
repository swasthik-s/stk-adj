"use client";

import { useMemo, useRef, useState } from "react";
import {
  Barcode,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  Download,
  Image as ImageIcon,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Type,
} from "lucide-react";
import { toast } from "sonner";

import { LABEL_DRAG_MIME, LabelCanvas, isBarcodeDataValid } from "@/components/label-canvas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { LABEL_SIZES, LABEL_SIZES_BY_CATEGORY, getLabelSize, labelSizeDetail } from "@/lib/label-sizes";
import type { LabelSize } from "@/lib/label-sizes";
import { imageElementFromFile, rasterizeImage, refreshImageRasters } from "@/lib/label-image";
import { BATCH_FIELDS } from "@/lib/label-batch";
import { saveLabelTemplate } from "@/lib/label-templates";
import {
  BARCODE_SYMBOLOGIES,
  LAYER_NAMES,
  TEXT_FONTS,
  barcodeFit,
  buildZpl,
  createElement,
  defaultDesign,
  downloadPrn,
  elementId,
  fitElements,
} from "@/lib/zpl";
import type {
  BarcodeSymbology,
  ElementType,
  ImageElement,
  LabelDesign,
  LabelElement,
  Rotation,
  TextFont,
} from "@/lib/zpl";
import { ZPL_COMMANDS } from "@/lib/zpl-commands";
import { cn } from "@/lib/utils";

const DRAFT_KEY = "stk-adj:label-designer:v1";
const MIN_INCHES = 0.25;
const MAX_WIDTH_IN = 12;
const MAX_HEIGHT_IN = 40;

const ELEMENT_ICONS: Record<ElementType, React.ComponentType<{ className?: string }>> = {
  text: Type,
  barcode: Barcode,
  qr: QrCode,
  box: Square,
  line: Minus,
  image: ImageIcon,
};

const PALETTE: Array<{ type: ElementType; label: string; hint: string }> = [
  { type: "text", label: "Text", hint: "^A0" },
  { type: "barcode", label: "Barcode", hint: "^BC" },
  { type: "qr", label: "QR code", hint: "^BQ" },
  { type: "box", label: "Box", hint: "^GB" },
  { type: "line", label: "Line", hint: "^GB" },
  { type: "image", label: "Image", hint: "^GF" },
];

const ROTATIONS: Array<{ value: Rotation; label: string }> = [
  { value: "N", label: "Normal (N)" },
  { value: "R", label: "90° (R)" },
  { value: "I", label: "180° (I)" },
  { value: "B", label: "270° (B)" },
];

function numeric(value: string, fallback: number) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatInches(value: number) {
  return String(Math.round(value * 100) / 100);
}

function customLabel(widthIn: number, heightIn: number) {
  return `Custom ${formatInches(widthIn)} × ${formatInches(heightIn)} in`;
}

function safeInches(value: string) {
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function clampInches(value: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(value, min), max) * 100) / 100;
}

function previewDims(size: { widthIn: number; heightIn: number }, maxWidth: number, maxHeight: number) {
  const ratio = size.widthIn / Math.max(size.heightIn, 0.1);
  let width = maxWidth;
  let height = width / ratio;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }
  return { width: Math.max(5, Math.round(width)), height: Math.max(5, Math.round(height)) };
}

function SizeShape({ size, dpi }: { size: LabelSize; dpi?: number }) {
  const box = previewDims(size, 104, 68);
  return (
    <div className="space-y-2">
      <div className="grid h-[76px] w-[120px] place-items-center rounded-md border border-border bg-muted/50 p-1.5">
        <div
          className="relative rounded-[2px] border border-black/70 bg-white shadow-sm"
          style={{ width: box.width, height: box.height }}
        >
          <span className="absolute inset-x-1 top-1 h-px bg-black/20" />
          <span className="absolute inset-x-1 bottom-1 h-px bg-black/20" />
        </div>
      </div>
      <div className="space-y-0.5">
        <p className="text-xs font-medium text-foreground">{size.name}</p>
        <p className="text-[11px] text-muted-foreground">{labelSizeDetail(size)}</p>
        {dpi ? (
          <p className="font-mono text-[10px] text-muted-foreground">
            {Math.round(size.widthIn * dpi)} × {Math.round(size.heightIn * dpi)} dots @ {dpi} dpi
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SizePicker({
  sizeId,
  widthIn,
  heightIn,
  dpi,
  onSelect,
  onCustom,
}: {
  sizeId: string;
  widthIn: number;
  heightIn: number;
  dpi: number;
  onSelect: (id: string) => void;
  onCustom: (widthIn: number, heightIn: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customWidth, setCustomWidth] = useState(() => formatInches(widthIn));
  const [customHeight, setCustomHeight] = useState(() => formatInches(heightIn));
  const label = sizeId === "custom" ? customLabel(widthIn, heightIn) : getLabelSize(sizeId).name;

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? LABEL_SIZES.filter(
          (item) => item.name.includes(needle) || item.category.toLowerCase().includes(needle) || item.id.includes(needle),
        )
      : LABEL_SIZES;
    return Object.entries(LABEL_SIZES_BY_CATEGORY)
      .map(([category, items]) => ({ category, items: items.filter((item) => matches.includes(item)) }))
      .filter((group) => group.items.length > 0);
  }, [query]);

  const total = groups.reduce((count, group) => count + group.items.length, 0);
  const trigger = previewDims({ widthIn, heightIn }, 20, 14);

  return (
    <div className="relative shrink-0">
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          if (!open) {
            setCustomWidth(formatInches(widthIn));
            setCustomHeight(formatInches(heightIn));
          }
          setOpen((value) => !value);
        }}
        className="h-8 w-[188px] justify-between gap-2 px-2 font-normal"
        aria-expanded={open}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="shrink-0 rounded-[2px] border border-foreground/40 bg-foreground/5"
            style={{ width: trigger.width, height: trigger.height }}
          />
          <span className="truncate text-xs font-medium">{label}</span>
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Button>
      {open ? (
        <>
          <button
            type="button"
            aria-label="Close size picker"
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute z-40 mt-1.5 w-[320px] overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search 200+ sizes…"
                className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
            </div>
            <TooltipProvider delayDuration={120}>
              <div className="max-h-72 overflow-y-auto p-1">
                {groups.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted-foreground">No label size matches “{query}”.</p>
                ) : null}
                {groups.map((group) => (
                  <div key={group.category} className="py-1">
                    <p className="px-2 py-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                      {group.category}
                    </p>
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className={cn(
                          "flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-accent",
                          item.id === sizeId && "bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelect(item.id);
                            setOpen(false);
                            setQuery("");
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left text-sm"
                        >
                          <span className="truncate">{item.name}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            {labelSizeDetail(item)}
                            {item.id === sizeId ? <Check className="size-3.5" /> : null}
                          </span>
                        </button>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Preview ${item.name}`}
                              className="grid size-5 shrink-0 place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                            >
                              <CircleHelp className="size-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="right" align="start" className="w-auto whitespace-normal p-2">
                            <SizeShape size={item} dpi={dpi} />
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </TooltipProvider>
            <form
              className="space-y-1.5 border-t border-border p-2"
              onSubmit={(event) => {
                event.preventDefault();
                const width = safeInches(customWidth);
                const height = safeInches(customHeight);
                if (width < MIN_INCHES || height < MIN_INCHES) {
                  toast.error(`Enter a width and height of at least ${MIN_INCHES} in`);
                  return;
                }
                onCustom(
                  clampInches(width, MIN_INCHES, MAX_WIDTH_IN),
                  clampInches(height, MIN_INCHES, MAX_HEIGHT_IN),
                );
                setOpen(false);
              }}
            >
              <p className="px-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                Custom size (inches)
              </p>
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Custom label width in inches"
                  type="number"
                  inputMode="decimal"
                  step={0.05}
                  min={MIN_INCHES}
                  max={MAX_WIDTH_IN}
                  value={customWidth}
                  onChange={(event) => setCustomWidth(event.target.value)}
                  className="h-7 min-w-0 text-xs tabular-nums"
                />
                <span className="text-xs text-muted-foreground">×</span>
                <Input
                  aria-label="Custom label height in inches"
                  type="number"
                  inputMode="decimal"
                  step={0.05}
                  min={MIN_INCHES}
                  max={MAX_HEIGHT_IN}
                  value={customHeight}
                  onChange={(event) => setCustomHeight(event.target.value)}
                  className="h-7 min-w-0 text-xs tabular-nums"
                />
                <Button type="submit" size="sm" className="h-7 shrink-0 px-2">
                  Apply
                </Button>
              </div>
              <p className="px-1 text-[10px] text-muted-foreground">
                {Math.round(safeInches(customWidth) * dpi)} × {Math.round(safeInches(customHeight) * dpi)} dots · up to{" "}
                {MAX_WIDTH_IN} × {MAX_HEIGHT_IN} in
              </p>
            </form>
            <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
              {total} of {LABEL_SIZES.length} sizes · hover ? to see the label shape
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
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

function CommandReference() {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? ZPL_COMMANDS.filter(
          (item) =>
            item.cmd.toLowerCase().includes(needle) ||
            item.name.toLowerCase().includes(needle) ||
            item.syntax.toLowerCase().includes(needle) ||
            item.note.toLowerCase().includes(needle),
        )
      : ZPL_COMMANDS;
    return matches.reduce<Record<string, typeof ZPL_COMMANDS>>((acc, item) => {
      (acc[item.group] ??= []).push(item);
      return acc;
    }, {});
  }, [query]);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8" title="ZPL II command reference">
          <BookOpen className="size-3.5" />
          <span className="hidden 2xl:inline">Reference</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>ZPL II command reference</DialogTitle>
          <DialogDescription>
            {ZPL_COMMANDS.length} commands covering label format, positioning, fonts, barcodes, graphics and printer control.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-md border border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search commands, syntax or descriptions"
            className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
        </div>
        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
          {Object.entries(groups).map(([group, items]) => (
            <section key={group} className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">{group}</p>
              {items.map((item) => (
                <div key={item.cmd} className="rounded-md border border-border p-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-mono text-xs font-medium">
                      {item.cmd} <span className="font-sans text-muted-foreground">· {item.name}</span>
                    </p>
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {item.syntax}
                    </code>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.note}</p>
                </div>
              ))}
            </section>
          ))}
          {Object.keys(groups).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No command matches “{query}”.</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function LabelDesignerWorkspace() {
  const [design, setDesign] = useState<LabelDesign>(defaultDesign);
  const [selectedId, setSelectedId] = useState<string | null>("title");
  const [zoom, setZoom] = useState(0.62);
  const [tab, setTab] = useState<"design" | "zpl">("design");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const zpl = useMemo(() => buildZpl(design), [design]);
  const selected = design.elements.find((element) => element.id === selectedId) ?? null;
  const sizeDots = {
    width: Math.round(design.widthIn * design.settings.dpi),
    height: Math.round(design.heightIn * design.settings.dpi),
  };
  const sizeName =
    design.sizeId === "custom" ? customLabel(design.widthIn, design.heightIn) : getLabelSize(design.sizeId).name;
  const invalidBarcode = design.elements.find(
    (element): element is Extract<LabelElement, { type: "barcode" }> =>
      element.type === "barcode" && !isBarcodeDataValid(element.symbology, element.data),
  );
  const barcodeFitInfo =
    selected && selected.type === "barcode" ? barcodeFit(selected, design.widthDots, design.heightDots) : null;

  function updateSettings(patch: Partial<LabelDesign["settings"]>) {
    setDesign((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  }

  function updateElement(id: string, patch: Partial<LabelElement>) {
    setDesign((current) => ({
      ...current,
      elements: current.elements.map((element) => (element.id === id ? ({ ...element, ...patch } as LabelElement) : element)),
    }));
  }

  function updateSelected(patch: Partial<LabelElement>) {
    if (selected) updateElement(selected.id, patch);
  }

  async function refreshRasters(elements: LabelElement[]) {
    const images = elements.filter((element): element is ImageElement => element.type === "image");
    if (images.length === 0) return elements;
    const refreshed = new Map((await refreshImageRasters(images)).map((element) => [element.id, element]));
    return elements.map((element) => refreshed.get(element.id) ?? element);
  }

  async function applyInches(widthIn: number, heightIn: number, sizeId: string) {
    const dpi = design.settings.dpi;
    const widthDots = Math.max(8, Math.round(widthIn * dpi));
    const heightDots = Math.max(8, Math.round(heightIn * dpi));
    const elements = await refreshRasters(
      fitElements(
        design.elements,
        { width: design.widthDots, height: design.heightDots },
        { width: widthDots, height: heightDots },
      ),
    );
    setDesign((current) => ({ ...current, sizeId, widthIn, heightIn, widthDots, heightDots, elements }));
  }

  function applySize(id: string) {
    const next = getLabelSize(id);
    void applyInches(next.widthIn, next.heightIn, next.id);
  }

  function applyCustomSize(widthIn: number, heightIn: number) {
    void applyInches(widthIn, heightIn, "custom");
  }

  async function applyDpi(dpi: 203 | 300) {
    const widthDots = Math.max(8, Math.round(design.widthIn * dpi));
    const heightDots = Math.max(8, Math.round(design.heightIn * dpi));
    const elements = await refreshRasters(
      fitElements(
        design.elements,
        { width: design.widthDots, height: design.heightDots },
        { width: widthDots, height: heightDots },
      ),
    );
    setDesign((current) => ({
      ...current,
      settings: { ...current.settings, dpi },
      widthDots,
      heightDots,
      elements,
    }));
  }

  async function importImage(file: File, point?: { x: number; y: number }) {
    try {
      const element = await imageElementFromFile(file, {
        x: point?.x,
        y: point?.y,
        maxWidth: design.widthDots,
        maxHeight: design.heightDots,
      });
      setDesign((current) => ({ ...current, elements: [...current.elements, element] }));
      setSelectedId(element.id);
      setTab("design");
      toast.success(`Placed ${element.name}`, { description: `${element.width} × ${element.height} dots · 1-bit ^GF raster` });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be imported");
    }
  }

  function dropFiles(files: File[], x: number, y: number) {
    const [file] = files;
    if (file) void importImage(file, { x, y });
  }

  async function resizeImage(element: ImageElement, patch: { width?: number; height?: number; threshold?: number }) {
    const width = Math.max(8, Math.round(patch.width ?? element.width));
    const height = Math.max(8, Math.round(patch.height ?? element.height));
    const threshold = Math.min(255, Math.max(0, Math.round(patch.threshold ?? element.threshold)));
    updateElement(element.id, { width, height, threshold });
    try {
      const bitmap = await rasterizeImage(element.src, width, height, threshold);
      updateElement(element.id, { bitmap });
    } catch {
      toast.error("Could not rebuild the image raster");
    }
  }

  function addElementAt(type: ElementType, x: number, y: number) {
    if (type === "image") {
      fileInputRef.current?.click();
      return;
    }
    const element = createElement(type, x, y);
    setDesign((current) => ({ ...current, elements: [...current.elements, element] }));
    setSelectedId(element.id);
    setTab("design");
  }

  function addElement(type: ElementType) {
    if (type === "image") {
      fileInputRef.current?.click();
      return;
    }
    addElementAt(type, 48 + design.elements.length * 6, 48 + design.elements.length * 6);
  }

  function removeElement(id: string) {
    setDesign((current) => ({ ...current, elements: current.elements.filter((element) => element.id !== id) }));
    if (selectedId === id) setSelectedId(null);
  }

  function duplicateElement(element: LabelElement) {
    const clone = { ...element, id: elementId(element.type), x: element.x + 16, y: element.y + 16 };
    setDesign((current) => ({ ...current, elements: [...current.elements, clone] }));
    setSelectedId(clone.id);
  }

  function nudgeZoom(delta: number) {
    setZoom((current) => Math.min(2, Math.max(0.25, Math.round((current + delta) * 100) / 100)));
  }

  async function copyZpl() {
    try {
      await navigator.clipboard.writeText(zpl);
      toast.success("ZPL copied to clipboard");
    } catch {
      toast.error("Could not access the clipboard");
    }
  }

  function download() {
    downloadPrn(design);
    toast.success("Downloaded .prn file", { description: "Send it to the printer with ~HS or a raw port." });
  }

  function saveAsPrintTemplate() {
    try {
      const firstText = design.elements.find((element) => element.type === "text");
      const suffix = firstText && firstText.type === "text" ? firstText.text.replace(/\{\{|\}\}/g, "").slice(0, 22) : "";
      const template = saveLabelTemplate(`${sizeName}${suffix ? ` · ${suffix}` : ""}`, design);
      toast.success(`Saved “${template.name}”`, {
        description: "Printing → Batch print merges CSV rows into this template.",
      });
    } catch {
      toast.error("Could not save the print template");
    }
  }

  function saveDraft() {
    try {
      // Rasters are large and can be rebuilt from the stored source, so leave them out.
      const payload: LabelDesign = {
        ...design,
        elements: design.elements.map((element) =>
          element.type === "image" ? { ...element, bitmap: null } : element,
        ),
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
      toast.success("Draft saved in this browser");
    } catch {
      toast.error("Could not save the draft", { description: "Large images may exceed the browser storage limit." });
    }
  }

  async function loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) {
        toast.info("No saved draft yet");
        return;
      }
      const parsed = JSON.parse(raw) as LabelDesign;
      if (!Array.isArray(parsed.elements)) throw new Error("invalid draft");
      const dpi = parsed.settings?.dpi === 300 ? 300 : 203;
      const normalized: LabelDesign = {
        ...parsed,
        widthIn: Number.isFinite(parsed.widthIn) ? parsed.widthIn : parsed.widthDots / dpi,
        heightIn: Number.isFinite(parsed.heightIn) ? parsed.heightIn : parsed.heightDots / dpi,
        elements: parsed.elements.map((element) => {
          if (element.type === "image") {
            return { ...element, threshold: element.threshold ?? 160, bitmap: element.bitmap ?? null };
          }
          if (element.type === "text") {
            return {
              ...element,
              font: element.font ?? "0",
              blockWidth: element.blockWidth ?? 0,
              align: element.align ?? "L",
              maxLines: element.maxLines ?? 3,
            };
          }
          return element;
        }),
      };
      const elements = await refreshRasters(normalized.elements);
      setDesign({ ...normalized, elements });
      setSelectedId(elements[0]?.id ?? null);
      toast.success("Draft restored");
    } catch {
      toast.error("Saved draft is not readable");
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importImage(file);
        }}
      />
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="hidden size-6 shrink-0 place-items-center rounded bg-foreground text-[9px] font-semibold text-background md:grid">
            ZPL
          </span>
          <SizePicker
            sizeId={design.sizeId}
            widthIn={design.widthIn}
            heightIn={design.heightIn}
            dpi={design.settings.dpi}
            onSelect={applySize}
            onCustom={applyCustomSize}
          />
          <div className="w-[104px] shrink-0">
            <Select
              value={String(design.settings.dpi)}
              onValueChange={(value) => void applyDpi(Number(value) === 300 ? 300 : 203)}
            >
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="203">203 dpi</SelectItem>
                <SelectItem value="300">300 dpi</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums xl:inline">
            {sizeDots.width} × {sizeDots.height} dots
          </span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5">
            {(["design", "zpl"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                aria-pressed={tab === value}
                className={cn(
                  "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                  tab === value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {value === "zpl" ? "ZPL" : "Design"}
              </button>
            ))}
          </div>
          {invalidBarcode ? (
            <span className="hidden items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive sm:flex">
              <span className="size-1.5 rounded-full bg-destructive" />
              Check barcode
            </span>
          ) : (
            <span className="hidden items-center gap-1.5 rounded-md border border-success/40 bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success sm:flex">
              <span className="size-1.5 rounded-full bg-success" />
              Valid ZPL
            </span>
          )}
          <span className="mx-0.5 hidden h-5 w-px bg-border sm:block" />
          <Button variant="ghost" size="icon" className="size-7" onClick={() => nudgeZoom(-0.1)} aria-label="Zoom out">
            <Minus className="size-3.5" />
          </Button>
          <span className="w-9 text-center text-[11px] text-muted-foreground tabular-nums">{Math.round(zoom * 100)}%</span>
          <Button variant="ghost" size="icon" className="size-7" onClick={() => nudgeZoom(0.1)} aria-label="Zoom in">
            <Plus className="size-3.5" />
          </Button>
          <span className="mx-0.5 hidden h-5 w-px bg-border sm:block" />
          <CommandReference />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" className="size-8" aria-label="Draft options">
                <RotateCcw className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel>Draft</DropdownMenuLabel>
              <DropdownMenuItem onSelect={saveDraft}>Save to this browser</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void loadDraft()}>Restore saved draft</DropdownMenuItem>
              <DropdownMenuItem onSelect={saveAsPrintTemplate}>Save as print template</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  setDesign(defaultDesign());
                  setSelectedId("title");
                  toast.success("Design reset");
                }}
              >
                Reset design
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" size="sm" className="h-8" onClick={copyZpl} title="Copy ZPL">
            <Copy className="size-3.5" />
            <span className="hidden 2xl:inline">Copy ZPL</span>
          </Button>
          <Button size="sm" className="h-8" onClick={download} title="Download .prn">
            <Download className="size-3.5" />
            <span className="hidden 2xl:inline">Download .prn</span>
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        <aside className="order-2 flex shrink-0 flex-col border-t border-border bg-background xl:order-1 xl:h-full xl:min-h-0 xl:w-[248px] xl:shrink-0 xl:border-t-0 xl:border-r">
          <PanelHeading trailing="Drag to label">Elements</PanelHeading>
          <div className="space-y-0.5 p-1.5">
            {PALETTE.map(({ type, label, hint }) => {
              const Icon = ELEMENT_ICONS[type];
              return (
                <button
                  key={type}
                  type="button"
                  draggable={type !== "image"}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(LABEL_DRAG_MIME, type);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => addElement(type)}
                  title={type === "image" ? "Upload PNG, JPG, GIF, WebP or SVG" : undefined}
                  className="group flex w-full cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent active:cursor-grabbing"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate text-xs font-medium">{label}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{hint}</span>
                  <Plus className="size-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              );
            })}
          </div>

          <PanelHeading trailing={`${design.elements.length}`}>Layers</PanelHeading>
          <div className="max-h-64 overflow-y-auto p-1.5 xl:max-h-none xl:min-h-0 xl:flex-1">
            {design.elements.length === 0 ? (
              <p className="px-2 py-4 text-xs text-muted-foreground">Insert an element to start.</p>
            ) : null}
            {design.elements.map((element) => {
              const Icon = ELEMENT_ICONS[element.type];
              const label =
                element.type === "text"
                  ? element.text.slice(0, 24) || LAYER_NAMES[element.type]
                  : element.type === "barcode" || element.type === "qr"
                    ? element.data.slice(0, 24)
                    : element.type === "image"
                      ? element.name.slice(0, 24) || LAYER_NAMES[element.type]
                      : LAYER_NAMES[element.type];
              return (
                <div
                  key={element.id}
                  className={cn(
                    "group flex items-center gap-0.5 rounded-md",
                    element.id === selectedId ? "bg-accent" : "hover:bg-accent/50",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(element.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs"
                  >
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{label}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                      {Math.round(element.x)},{Math.round(element.y)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${LAYER_NAMES[element.type]}`}
                    onClick={() => removeElement(element.id)}
                    className="mr-1 grid size-5 shrink-0 place-items-center rounded text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        <section className="relative order-1 flex h-[62vh] min-w-0 shrink-0 flex-col overflow-hidden bg-muted/50 xl:order-2 xl:h-auto xl:flex-1 xl:shrink">
          {tab === "design" ? (
            <LabelCanvas
              widthDots={design.widthDots}
              heightDots={design.heightDots}
              elements={design.elements}
              selectedId={selectedId}
              zoom={zoom}
              onSelect={setSelectedId}
              onMove={(id, x, y) => updateElement(id, { x, y })}
              onResize={(id, patch) => updateElement(id, patch)}
              onDrop={addElementAt}
              onDropFiles={dropFiles}
              onDuplicate={duplicateElement}
              onDelete={removeElement}
            />
          ) : (
            <pre className="h-full overflow-auto bg-background p-5 font-mono text-[11px] leading-relaxed">{zpl}</pre>
          )}
        </section>

        <aside className="order-3 flex shrink-0 flex-col border-t border-border bg-background xl:h-full xl:min-h-0 xl:w-[304px] xl:shrink-0 xl:border-t-0 xl:border-l">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <p className="truncate text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              {selected ? LAYER_NAMES[selected.type] : "Document"}
            </p>
            {selected ? (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Duplicate element"
                  onClick={() => duplicateElement(selected)}
                  className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Copy className="size-3" />
                </button>
                <button
                  type="button"
                  aria-label="Delete element"
                  onClick={() => removeElement(selected.id)}
                  className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-destructive"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
            {selected ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <NumberField label="X (dots)" value={selected.x} onChange={(x) => updateSelected({ x })} />
                  <NumberField label="Y (dots)" value={selected.y} onChange={(y) => updateSelected({ y })} />
                </div>

                {selected.type === "text" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Text (^FD)</Label>
                      <Textarea
                        rows={2}
                        value={selected.text}
                        onChange={(event) => updateSelected({ text: event.target.value })}
                        className="text-sm"
                      />
                      <div className="flex flex-wrap gap-1">
                        {BATCH_FIELDS.map((field) => (
                          <button
                            key={field.key}
                            type="button"
                            title={`Insert the ${field.label} column from a batch`}
                            onClick={() =>
                              updateSelected({
                                text: selected.text.trim()
                                  ? `${selected.text} ${field.token}`
                                  : field.token,
                              })
                            }
                            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {field.token}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Font (^A)</Label>
                      <Select
                        value={selected.font}
                        onValueChange={(value) => updateSelected({ font: value as TextFont })}
                      >
                        <SelectTrigger className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TEXT_FONTS.map((font) => (
                            <SelectItem key={font.value} value={font.value}>
                              {font.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-[10px] text-muted-foreground">
                        {TEXT_FONTS.find((font) => font.value === selected.font)?.detail}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <NumberField
                        label="Height"
                        value={selected.height}
                        onChange={(height) => updateSelected({ height })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Width"
                        value={selected.width}
                        onChange={(width) => updateSelected({ width })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Field width (^FB)"
                        value={selected.blockWidth}
                        onChange={(blockWidth) => updateSelected({ blockWidth })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Max lines"
                        value={selected.maxLines}
                        onChange={(maxLines) => updateSelected({ maxLines: Math.max(1, maxLines) })}
                        min={1}
                        max={99}
                      />
                    </div>
                    {selected.blockWidth > 0 ? (
                      <div className="space-y-1.5">
                        <Label className="text-[11px] text-muted-foreground">Alignment (^FB)</Label>
                        <Select
                          value={selected.align}
                          onValueChange={(value) => updateSelected({ align: value as "L" | "C" | "R" })}
                        >
                          <SelectTrigger className="h-7 w-full text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="L">Left</SelectItem>
                            <SelectItem value="C">Centre</SelectItem>
                            <SelectItem value="R">Right</SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-[10px] leading-relaxed text-muted-foreground">
                          Field width wraps the text inside ^FB. Set it to 0 to keep a single line.
                        </p>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-2">
                      <Label htmlFor="reverse-text" className="text-xs font-normal">
                        Reverse (^FR)
                      </Label>
                      <Switch
                        id="reverse-text"
                        checked={selected.reverse}
                        onCheckedChange={(reverse) => updateSelected({ reverse })}
                      />
                    </div>
                  </>
                ) : null}

                {selected.type === "barcode" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Symbology</Label>
                      <Select
                        value={selected.symbology}
                        onValueChange={(value) => updateSelected({ symbology: value as BarcodeSymbology })}
                      >
                        <SelectTrigger className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {BARCODE_SYMBOLOGIES.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Data</Label>
                      <Input
                        value={selected.data}
                        onChange={(event) => updateSelected({ data: event.target.value })}
                        className="h-7 font-mono text-xs"
                      />
                      <div className="flex flex-wrap gap-1">
                        {BATCH_FIELDS.map((field) => (
                          <button
                            key={field.key}
                            type="button"
                            title={`Encode the ${field.label} column from a batch`}
                            onClick={() =>
                              updateSelected({
                                data: /^\{\{[^}]+\}\}$/.test(selected.data) || !selected.data ? field.token : selected.data,
                              })
                            }
                            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {field.token}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <NumberField
                        label="Height"
                        value={selected.height}
                        onChange={(height) => updateSelected({ height })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Module (max)"
                        value={selected.moduleWidth}
                        onChange={(moduleWidth) => updateSelected({ moduleWidth })}
                        min={1}
                        max={10}
                      />
                    </div>
                    {barcodeFitInfo ? (
                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        {barcodeFitInfo.modules === null
                          ? "2D codes keep the module width you set."
                          : `Auto fit: ${barcodeFitInfo.moduleWidth} dot module · ${barcodeFitInfo.dots} of ${barcodeFitInfo.limit} dots used.`}
                      </p>
                    ) : null}
                    {barcodeFitInfo && !barcodeFitInfo.fits ? (
                      <p className="text-[11px] leading-relaxed text-destructive">
                        The bars are wider than the label space, even at 1 dot. Move the barcode nearer the left edge, use
                        a wider label, or use a shorter code such as EAN-13.
                      </p>
                    ) : null}
                    <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-2">
                      <Label htmlFor="human-readable" className="text-xs font-normal">
                        Interpretation line
                      </Label>
                      <Switch
                        id="human-readable"
                        checked={selected.humanReadable}
                        onCheckedChange={(humanReadable) => updateSelected({ humanReadable })}
                      />
                    </div>
                    {!isBarcodeDataValid(selected.symbology, selected.data) ? (
                      <p className="text-[11px] leading-relaxed text-destructive">
                        Data does not match {selected.symbology.toUpperCase()} requirements.
                      </p>
                    ) : null}
                  </>
                ) : null}

                {selected.type === "qr" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Data (^FD…A,)</Label>
                      <Textarea
                        rows={2}
                        value={selected.data}
                        onChange={(event) => updateSelected({ data: event.target.value })}
                        className="font-mono text-xs"
                      />
                      <div className="flex flex-wrap gap-1">
                        {BATCH_FIELDS.map((field) => (
                          <button
                            key={field.key}
                            type="button"
                            title={`Encode the ${field.label} column from a batch`}
                            onClick={() => updateSelected({ data: field.token })}
                            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {field.token}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <NumberField
                        label="Magnification"
                        value={selected.magnification}
                        onChange={(magnification) => updateSelected({ magnification })}
                        min={1}
                        max={100}
                      />
                      <div className="space-y-1.5">
                        <Label className="text-[11px] text-muted-foreground">Error correction</Label>
                        <Select
                          value={selected.errorCorrection}
                          onValueChange={(value) => updateSelected({ errorCorrection: value as "L" | "M" | "Q" | "H" })}
                        >
                          <SelectTrigger className="h-7 w-full text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="L">L — low</SelectItem>
                            <SelectItem value="M">M — medium</SelectItem>
                            <SelectItem value="Q">Q — quartile</SelectItem>
                            <SelectItem value="H">H — high</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </>
                ) : null}

                {selected.type === "box" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <NumberField label="Width" value={selected.width} onChange={(width) => updateSelected({ width })} />
                    <NumberField label="Height" value={selected.height} onChange={(height) => updateSelected({ height })} />
                    <NumberField
                      label="Thickness"
                      value={selected.thickness}
                      onChange={(thickness) => updateSelected({ thickness })}
                      min={1}
                    />
                    <NumberField
                      label="Rounding"
                      value={selected.rounding}
                      onChange={(rounding) => updateSelected({ rounding })}
                      min={0}
                      max={8}
                    />
                  </div>
                ) : null}

                {selected.type === "line" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <NumberField label="Length" value={selected.length} onChange={(length) => updateSelected({ length })} />
                    <NumberField
                      label="Thickness"
                      value={selected.thickness}
                      onChange={(thickness) => updateSelected({ thickness })}
                      min={1}
                    />
                    <div className="col-span-2 flex items-center justify-between rounded-md border border-border px-2.5 py-2">
                      <Label htmlFor="vertical-line" className="text-xs font-normal">
                        Vertical
                      </Label>
                      <Switch
                        id="vertical-line"
                        checked={selected.vertical}
                        onCheckedChange={(vertical) => updateSelected({ vertical })}
                      />
                    </div>
                  </div>
                ) : null}

                {selected.type === "image" ? (
                  <>
                    <div className="flex items-center gap-2 rounded-md border border-border p-2">
                      {selected.bitmap ? (
                        <img
                          src={selected.bitmap.preview}
                          alt=""
                          className="size-10 shrink-0 rounded-sm border border-border object-contain"
                          style={{ imageRendering: "pixelated" }}
                        />
                      ) : (
                        <div className="size-10 shrink-0 rounded-sm border border-border bg-muted" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{selected.name}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          ^GFA · 1-bit · {selected.bitmap?.width ?? selected.width} ×{" "}
                          {selected.bitmap?.height ?? selected.height}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <NumberField
                        label="Width"
                        value={selected.width}
                        onChange={(width) => void resizeImage(selected, { width })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Height"
                        value={selected.height}
                        onChange={(height) => void resizeImage(selected, { height })}
                        suffix="dots"
                      />
                      <NumberField
                        label="Threshold"
                        value={selected.threshold}
                        onChange={(threshold) => void resizeImage(selected, { threshold })}
                        min={0}
                        max={255}
                      />
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Pixels darker than the threshold print black. The canvas shows the 1-bit raster sent with ^GFA, so
                      it matches the printed label.
                    </p>
                  </>
                ) : null}

                {"rotation" in selected ? (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">Rotation</Label>
                    <Select
                      value={selected.rotation}
                      onValueChange={(value) => updateSelected({ rotation: value as Rotation })}
                    >
                      <SelectTrigger className="h-7 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROTATIONS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
                <p className="text-xs font-medium">{sizeName}</p>
                <p className="text-[11px] text-muted-foreground">
                  {Math.round(design.widthIn * 25.4)} × {Math.round(design.heightIn * 25.4)} mm · {sizeDots.width} ×{" "}
                  {sizeDots.height} dots
                </p>
                <p className="text-[11px] text-muted-foreground">Select an element on the label to edit its properties.</p>
              </div>
            )}

            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Print settings</p>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Copies (^PQ)"
                  value={design.settings.copies}
                  onChange={(copies) => updateSettings({ copies })}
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
              <p className="pt-1 text-[10px] leading-relaxed text-muted-foreground">
                ^CI28 UTF-8 · ^FH escapes for ^ ~ _ · send the .prn as a raw job or paste the ZPL into Zebra Setup
                Utilities.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
