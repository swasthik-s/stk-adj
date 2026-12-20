"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import {
  ArrowDown,
  ArrowUp,
  Barcode,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Magnet,
  Maximize2,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  Square,
  Trash2,
  TriangleAlert,
  Type,
  Undo2,
  Redo2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";

import { LABEL_DRAG_MIME, LabelCanvas, isBarcodeDataValid } from "@/components/label-canvas";
import { CommandReference, SizePicker, clampInches, customLabel, formatInches, safeInches } from "@/components/label-size-picker";
import { Button } from "@/components/ui/button";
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
import { BATCH_FIELDS } from "@/lib/label-batch";
import { imageElementFromFile, rasterizeImage, refreshImageRasters } from "@/lib/label-image";
import { getLabelSize } from "@/lib/label-sizes";
import { saveLabelTemplate } from "@/lib/label-templates";
import { cn } from "@/lib/utils";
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
  BarcodeElement,
  ElementPatch,
  ElementType,
  ImageElement,
  LabelDesign,
  LabelElement,
  Rotation,
} from "@/lib/zpl";

const DRAFT_KEY = "stk-adj:label-designer:v1";
const ROTATIONS: Rotation[] = ["N", "R", "I", "B"];
const NEXT_ROTATION: Record<Rotation, Rotation> = { N: "R", R: "I", I: "B", B: "N" };
const HISTORY_LIMIT = 50;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;

type Box = { w: number; h: number; approx: boolean };

/** Approximate printed footprint of an element in dots. Used for guides in the panels, not for ZPL. */
function boundsOf(element: LabelElement, design: LabelDesign): Box {
  let w = 0;
  let h = 0;
  let approx = false;
  switch (element.type) {
    case "text": {
      h = element.height;
      if (element.blockWidth > 0) {
        w = element.blockWidth;
      } else {
        const longest = Math.max(...element.text.split("\n").map((line) => line.length), 1);
        w = Math.min(design.widthDots, Math.round(longest * element.height * 0.62));
        approx = true;
      }
      break;
    }
    case "barcode": {
      const fit = barcodeFit(element, design.widthDots, design.heightDots);
      h = element.height;
      if (fit.modules === null) {
        w = element.height;
        approx = true;
      } else {
        w = fit.dots;
      }
      break;
    }
    case "qr":
      w = element.magnification * 25;
      h = w;
      break;
    case "box":
    case "image":
      w = element.width;
      h = element.height;
      break;
    case "line":
      w = element.vertical ? element.thickness : element.length;
      h = element.vertical ? element.length : element.thickness;
      break;
  }
  if ("rotation" in element && element.rotation === "R") {
    [w, h] = [h, w];
  }
  return { w, h, approx };
}

function displayName(element: LabelElement) {
  if (element.label?.trim()) return element.label.trim();
  switch (element.type) {
    case "text":
      return element.text.replace(/\s+/g, " ").trim().slice(0, 24) || "Text";
    case "barcode":
    case "qr":
      return element.data.slice(0, 24) || LAYER_NAMES[element.type];
    case "image":
      return element.name || "Image";
    default:
      return LAYER_NAMES[element.type];
  }
}

const LAYER_ICONS: Record<ElementType, LucideIcon> = {
  text: Type,
  barcode: Barcode,
  qr: QrCode,
  box: Square,
  line: Minus,
  image: ImageIcon,
};

const PALETTE: Array<{ type: ElementType; label: string; key?: string; icon: LucideIcon }> = [
  { type: "text", label: "Text", key: "T", icon: Type },
  { type: "barcode", label: "Barcode", key: "B", icon: Barcode },
  { type: "qr", label: "QR code", key: "Q", icon: QrCode },
  { type: "box", label: "Box", icon: Square },
  { type: "line", label: "Line", icon: Minus },
  { type: "image", label: "Image", icon: ImageIcon },
];

type Issue = { key: string; level: "error" | "warn"; message: string; hint?: string; elementId?: string };

function barcodeHint(element: BarcodeElement) {
  switch (element.symbology) {
    case "ean13":
      return "EAN-13 needs 12 or 13 digits.";
    case "upca":
      return "UPC-A needs 11 or 12 digits.";
    case "i2of5":
      return "Interleaved 2 of 5 needs an even number of digits.";
    case "code39":
      return "Code 39 allows 0–9, A–Z and - . $ / + %.";
    default:
      return element.data.length === 0 ? "Add data to print a barcode." : "This data does not fit the chosen symbology.";
  }
}

function collectIssues(design: LabelDesign): Issue[] {
  const issues: Issue[] = [];
  for (const element of design.elements) {
    if (element.hidden) continue;
    const name = displayName(element);
    if (element.type === "barcode" || element.type === "qr") {
      if (element.data.trim() === "") {
        issues.push({ key: `${element.id}:data`, level: "error", message: `“${name}” has no data.`, hint: "Add the value to encode.", elementId: element.id });
      } else if (element.type === "barcode" && !isBarcodeDataValid(element.symbology, element.data)) {
        issues.push({ key: `${element.id}:valid`, level: "error", message: `“${name}” is not valid for this symbology.`, hint: barcodeHint(element), elementId: element.id });
      }
    }
    if (element.type === "barcode") {
      const fit = barcodeFit(element, design.widthDots, design.heightDots);
      if (!fit.fits && fit.modules !== null) {
        issues.push({
          key: `${element.id}:fit`,
          level: "error",
          message: `“${name}” is too long for the space left (${fit.modules} dots at 1×, ${fit.limit} free).`,
          hint: "Move it left, turn it 90°, or use a smaller symbology.",
          elementId: element.id,
        });
      }
    }
    if (element.type === "image" && !element.bitmap) {
      issues.push({
        key: `${element.id}:bitmap`,
        level: "warn",
        message: `“${name}” has no raster and will not print.`,
        hint: "Delete it and add the image again.",
        elementId: element.id,
      });
    }
    // Off-label checks first.
    const box = boundsOf(element, design);
    const tolerance = 1;
    if (element.x < -tolerance || element.y < -tolerance) {
      issues.push({ key: `${element.id}:origin`, level: "warn", message: `“${name}” starts outside the label and will be cut off.`, hint: "Move it inside the white area.", elementId: element.id });
    } else if (
      (box.approx ? element.y + box.h > design.heightDots + tolerance : element.x + box.w > design.widthDots + tolerance || element.y + box.h > design.heightDots + tolerance)
    ) {
      issues.push({ key: `${element.id}:edge`, level: "warn", message: `“${name}” runs past the label edge and will be cut off.`, hint: "Shrink it or move it inside.", elementId: element.id });
    }
  }
  return issues;
}

function ToolButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35",
        active && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Section({ title, children, open = true, trailing }: { title: string; children: ReactNode; open?: boolean; trailing?: ReactNode }) {
  return (
    <details open={open} className="group border-b border-border px-3 py-2.5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase select-none [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span className="flex items-center gap-1.5">
          {trailing}
          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="space-y-2.5 pt-2.5">{children}</div>
    </details>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label className="text-[11px] font-normal text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  label,
  min = -100000,
  max = 100000,
  step = 1,
  suffix,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);

  const clamp = (raw: number) => Math.min(max, Math.max(min, Math.round(raw * 1000) / 1000));

  return (
    <div className="relative min-w-0">
      <Input
        type="number"
        inputMode="decimal"
        aria-label={label}
        value={text}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const parsed = Number(raw.replace(",", "."));
          if (raw.trim() === "" || !Number.isFinite(parsed)) return;
          onChange(clamp(parsed));
        }}
        onBlur={() => {
          const parsed = Number(text.replace(",", "."));
          if (text.trim() === "" || !Number.isFinite(parsed)) {
            setText(String(value));
            return;
          }
          const next = clamp(parsed);
          setText(String(next));
          if (next !== value) onChange(next);
        }}
        className={cn("h-7 w-full text-xs tabular-nums", suffix && "pr-9")}
      />
      {suffix ? (
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] text-muted-foreground">{suffix}</span>
      ) : null}
    </div>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-xs text-foreground">{label}</span>
        {hint ? <span className="block text-[10px] leading-snug text-muted-foreground">{hint}</span> : null}
      </span>
      <Switch size="sm" checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function rotationSelect(value: Rotation, onChange: (value: Rotation) => void) {
  const names: Record<Rotation, string> = { N: "0° (normal)", R: "90° clockwise", I: "180°", B: "270°" };
  return (
    <Select value={value} onValueChange={(next) => onChange(next as Rotation)}>
      <SelectTrigger className="h-7 w-full text-xs" aria-label="Rotation">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROTATIONS.map((item) => (
          <SelectItem key={item} value={item}>
            {names[item]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function LabelDesigner() {
  const [design, setDesignState] = useState<LabelDesign>(() => defaultDesign());
  const designRef = useRef(design);
  const setDesign: Dispatch<SetStateAction<LabelDesign>> = (action) => {
    const next = typeof action === "function" ? (action as (current: LabelDesign) => LabelDesign)(designRef.current) : action;
    designRef.current = next;
    setDesignState(next);
  };

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [past, setPast] = useState<LabelDesign[]>([]);
  const [future, setFuture] = useState<LabelDesign[]>([]);
  const pastRef = useRef<LabelDesign[]>([]);
  const futureRef = useRef<LabelDesign[]>([]);
  const lastCommitRef = useRef<{ key: string; at: number } | null>(null);
  const gestureBaseRef = useRef<LabelDesign | null>(null);

  const [zoom, setZoom] = useState(1);
  const [showGrid, setShowGrid] = useState(true);
  const [snap, setSnap] = useState(true);
  const [rightView, setRightView] = useState<"design" | "zpl">("design");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [sizeWidth, setSizeWidth] = useState(() => formatInches(designRef.current.widthIn));
  const [sizeHeight, setSizeHeight] = useState(() => formatInches(designRef.current.heightIn));
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rasterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedId = selectedIds.length > 0 ? selectedIds[selectedIds.length - 1] : null;
  const selected = selectedId ? design.elements.find((element) => element.id === selectedId) ?? null : null;
  const visibleCount = design.elements.filter((element) => !element.hidden).length;
  const sizeName = design.sizeId === "custom" ? customLabel(design.widthIn, design.heightIn) : getLabelSize(design.sizeId).name;

  const zpl = useMemo(() => buildZpl(design), [design]);
  const issues = useMemo(() => collectIssues(design), [design]);
  const errorCount = issues.filter((issue) => issue.level === "error").length;

  useEffect(() => {
    setSizeWidth(formatInches(design.widthIn));
    setSizeHeight(formatInches(design.heightIn));
  }, [design.widthIn, design.heightIn]);

  useEffect(() => {
    return () => {
      if (rasterTimerRef.current) clearTimeout(rasterTimerRef.current);
    };
  }, []);

  // ------------------------------------------------------------------ history

  function syncHistory() {
    pastRef.current = pastRef.current.slice(-(HISTORY_LIMIT - 1));
    futureRef.current = [];
    setPast([...pastRef.current]);
    setFuture([]);
  }

  function commit(mutator: (current: LabelDesign) => LabelDesign, coalesceKey?: string) {
    const before = designRef.current;
    const next = mutator(before);
    if (next === before) return;
    const now = Date.now();
    const last = lastCommitRef.current;
    if (!coalesceKey || !last || last.key !== coalesceKey || now - last.at > 900) {
      pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), { ...before, elements: before.elements.map((element) => ({ ...element })) }];
      futureRef.current = [];
      setPast([...pastRef.current]);
      setFuture([]);
    }
    lastCommitRef.current = coalesceKey ? { key: coalesceKey, at: now } : null;
    setDesign(next);
  }

  /** Change the design without a history step. Used for live drag, resize and raster updates. */
  function live(mutator: (current: LabelDesign) => LabelDesign) {
    setDesign(mutator);
  }

  function undo() {
    const previous = pastRef.current[pastRef.current.length - 1];
    if (!previous) return;
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [...futureRef.current, designRef.current];
    setPast([...pastRef.current]);
    setFuture([...futureRef.current]);
    lastCommitRef.current = null;
    setDesign(previous);
    setSelectedIds((ids) => ids.filter((id) => previous.elements.some((element) => element.id === id)));
  }

  function redo() {
    const next = futureRef.current[futureRef.current.length - 1];
    if (!next) return;
    futureRef.current = futureRef.current.slice(0, -1);
    pastRef.current = [...pastRef.current, designRef.current];
    setPast([...pastRef.current]);
    setFuture([...futureRef.current]);
    lastCommitRef.current = null;
    setDesign(next);
    setSelectedIds((ids) => ids.filter((id) => next.elements.some((element) => element.id === id)));
  }

  function beginGesture() {
    gestureBaseRef.current = { ...designRef.current, elements: designRef.current.elements.map((element) => ({ ...element })) };
  }

  function endGesture() {
    const base = gestureBaseRef.current;
    gestureBaseRef.current = null;
    if (!base) return;
    if (base === designRef.current || JSON.stringify(base.elements) === JSON.stringify(designRef.current.elements)) return;
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), base];
    futureRef.current = [];
    setPast([...pastRef.current]);
    setFuture([]);
    lastCommitRef.current = null;
  }

  // ------------------------------------------------------------------ element edits

  function updateElement(id: string, patch: ElementPatch, coalesceKey?: string) {
    commit(
      (current) => ({
        ...current,
        elements: current.elements.map((element) => (element.id === id ? ({ ...element, ...patch } as LabelElement) : element)),
      }),
      coalesceKey,
    );
  }

  function select(id: string | null, additive = false) {
    if (id === null) {
      setSelectedIds([]);
      return;
    }
    setSelectedIds((current) => {
      if (!additive) return [id];
      return current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    });
  }

  function spawn(type: ElementType, x?: number, y?: number) {
    if (type === "image") {
      fileInputRef.current?.click();
      return;
    }
    const offset = 24 + (design.elements.length % 8) * 14;
    const element = createElement(type, x ?? offset, y ?? offset);
    commit((current) => ({ ...current, elements: [...current.elements, element] }));
    setSelectedIds([element.id]);
    setRightView("design");
  }

  function addAt(type: ElementType, x: number, y: number) {
    spawn(type, Math.max(0, Math.round(x)), Math.max(0, Math.round(y)));
  }

  function duplicate() {
    if (selectedIds.length === 0) return;
    const clones: LabelElement[] = [];
    for (const element of design.elements) {
      if (!selectedIds.includes(element.id)) continue;
      clones.push({ ...element, id: elementId(element.type), x: element.x + 16, y: element.y + 16 });
    }
    if (clones.length === 0) return;
    commit((current) => ({ ...current, elements: [...current.elements, ...clones] }));
    setSelectedIds(clones.map((clone) => clone.id));
  }

  function removeSelected() {
    if (selectedIds.length === 0) return;
    commit((current) => ({ ...current, elements: current.elements.filter((element) => !selectedIds.includes(element.id)) }));
    setSelectedIds([]);
  }

  function rotateSelected() {
    const primary = design.elements.find((element) => element.id === selectedId);
    if (!primary) return;
    const targets = selectedIds.length > 1 ? design.elements.filter((element) => selectedIds.includes(element.id)) : [primary];
    commit((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        if (!targets.includes(element) || !("rotation" in element)) return element;
        return { ...element, rotation: NEXT_ROTATION[element.rotation] } as LabelElement;
      }),
    }));
  }

  function arrange(dir: "up" | "down" | "front" | "back") {
    if (!selectedId) return;
    commit((current) => {
      const index = current.elements.findIndex((element) => element.id === selectedId);
      if (index < 0) return current;
      const elements = [...current.elements];
      const [item] = elements.splice(index, 1);
      let target = index;
      if (dir === "up") target = Math.min(elements.length, index + 1);
      if (dir === "down") target = Math.max(0, index - 1);
      if (dir === "front") target = elements.length;
      if (dir === "back") target = 0;
      elements.splice(target, 0, item);
      return { ...current, elements };
    });
  }

  function moveLayer(id: string, direction: 1 | -1) {
    commit((current) => {
      const index = current.elements.findIndex((element) => element.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.elements.length) return current;
      const elements = [...current.elements];
      [elements[index], elements[target]] = [elements[target], elements[index]];
      return { ...current, elements };
    });
  }

  function toggleHidden(id: string) {
    commit((current) => ({
      ...current,
      elements: current.elements.map((element) => (element.id === id ? { ...element, hidden: !element.hidden } : element)),
    }));
  }

  function startRename(element: LabelElement) {
    setRenamingId(element.id);
    setRenameText(element.label ?? "");
  }

  function finishRename(commitName: boolean) {
    const id = renamingId;
    const text = renameText.trim();
    setRenamingId(null);
    if (!commitName || !id) return;
    const element = designRef.current.elements.find((item) => item.id === id);
    if (!element) return;
    const nextLabel = text || undefined;
    if ((element.label ?? undefined) === nextLabel) return;
    commit((current) => ({
      ...current,
      elements: current.elements.map((item) => (item.id === id ? { ...item, label: nextLabel } : item)),
    }));
  }

  function moveBy(ids: string[], dx: number, dy: number, coalesceKey?: string) {
    if (ids.length === 0) return;
    commit(
      (current) => ({
        ...current,
        elements: current.elements.map((element) =>
          ids.includes(element.id) ? { ...element, x: Math.round(element.x + dx), y: Math.round(element.y + dy) } : element,
        ),
      }),
      coalesceKey ?? `move:${ids.join(",")}`,
    );
  }

  function nudgeZoom(delta: number) {
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((current + delta) * 100) / 100)));
  }

  function fitView() {
    if (viewport.w <= 0 || viewport.h <= 0) return;
    const pad = 72;
    const next = Math.min((viewport.w - pad) / design.widthDots, (viewport.h - pad) / design.heightDots);
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100)));
  }

  // ------------------------------------------------------------------ rasters, size, dpi

  function refreshAllRasters() {
    const images = designRef.current.elements.filter((element): element is ImageElement => element.type === "image");
    if (images.length === 0) return;
    void refreshImageRasters(images).then((refreshed) => {
      const map = new Map(refreshed.map((element) => [element.id, element]));
      live((current) => ({ ...current, elements: current.elements.map((element) => map.get(element.id) ?? element) }));
    });
  }

  function scheduleRasterize(id: string) {
    if (rasterTimerRef.current) clearTimeout(rasterTimerRef.current);
    rasterTimerRef.current = setTimeout(() => {
      const element = designRef.current.elements.find((item) => item.id === id);
      if (!element || element.type !== "image") return;
      const { width, height, threshold, src } = element;
      void rasterizeImage(src, Math.max(8, Math.round(width)), Math.max(8, Math.round(height)), threshold)
        .then((bitmap) => {
          live((current) => ({
            ...current,
            elements: current.elements.map((item) => (item.id === id && item.type === "image" ? { ...item, bitmap } : item)),
          }));
        })
        .catch(() => toast.error("Could not rebuild the image raster"));
    }, 320);
  }

  function applyDims(widthIn: number, heightIn: number, sizeId: string) {
    const dpi = design.settings.dpi;
    const widthDots = Math.max(8, Math.round(widthIn * dpi));
    const heightDots = Math.max(8, Math.round(heightIn * dpi));
    if (widthIn === design.widthIn && heightIn === design.heightIn && widthDots === design.widthDots && heightDots === design.heightDots && sizeId === design.sizeId) return;
    commit((current) => ({
      ...current,
      sizeId,
      widthIn,
      heightIn,
      widthDots,
      heightDots,
      elements: fitElements(current.elements, { width: current.widthDots, height: current.heightDots }, { width: widthDots, height: heightDots }),
    }));
    refreshAllRasters();
  }

  function applyCustomInches() {
    const width = safeInches(sizeWidth);
    const height = safeInches(sizeHeight);
    if (width < 0.25 || height < 0.25) {
      toast.error("Enter a width and height of at least 0.25 in");
      return;
    }
    applyDims(clampInches(width, 0.25, 12), clampInches(height, 0.25, 40), "custom");
  }

  function applyRotationOfLabel() {
    commit((current) => ({
      ...current,
      sizeId: "custom",
      widthIn: current.heightIn,
      heightIn: current.widthIn,
      widthDots: current.heightDots,
      heightDots: current.widthDots,
      elements: fitElements(current.elements, { width: current.widthDots, height: current.heightDots }, { width: current.heightDots, height: current.widthDots }),
    }));
    refreshAllRasters();
  }

  function applyDpi(dpi: 203 | 300) {
    const current = designRef.current;
    if (current.settings.dpi === dpi) return;
    const widthDots = Math.max(8, Math.round(current.widthIn * dpi));
    const heightDots = Math.max(8, Math.round(current.heightIn * dpi));
    commit((value) => ({
      ...value,
      settings: { ...value.settings, dpi },
      widthDots,
      heightDots,
      elements: fitElements(value.elements, { width: value.widthDots, height: value.heightDots }, { width: widthDots, height: heightDots }),
    }));
    refreshAllRasters();
  }

  function updateSettings(patch: Partial<LabelDesign["settings"]>, key?: string) {
    commit((current) => ({ ...current, settings: { ...current.settings, ...patch } }), key ? `settings:${key}` : undefined);
  }

  // ------------------------------------------------------------------ images

  async function importImage(file: File, at?: { x: number; y: number }) {
    try {
      const element = await imageElementFromFile(file, {
        x: at?.x ?? 24 + (design.elements.length % 8) * 14,
        y: at?.y ?? 24 + (design.elements.length % 8) * 14,
        maxWidth: design.widthDots,
        maxHeight: design.heightDots,
      });
      commit((current) => ({
        ...current,
        elements: [...current.elements, { ...element, x: Math.max(0, element.x), y: Math.max(0, element.y) }],
      }));
      setSelectedIds([element.id]);
      setRightView("design");
      toast.success(`Placed ${element.name}`, { description: `${element.width} × ${element.height} dots · 1-bit raster` });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be imported");
    }
  }

  function onDropFiles(files: File[], x: number, y: number) {
    const [file] = files;
    if (file) void importImage(file, { x, y });
  }

  // ------------------------------------------------------------------ draft, templates, output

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

  function saveDraft() {
    try {
      const payload: LabelDesign = {
        ...design,
        elements: design.elements.map((element) => (element.type === "image" ? { ...element, bitmap: null } : element)),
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
        sizeId: parsed.sizeId ?? "custom",
        widthIn: Number.isFinite(parsed.widthIn) ? parsed.widthIn : parsed.widthDots / dpi,
        heightIn: Number.isFinite(parsed.heightIn) ? parsed.heightIn : parsed.heightDots / dpi,
        settings: {
          dpi,
          copies: parsed.settings?.copies ?? 1,
          darkness: parsed.settings?.darkness ?? 15,
          speed: parsed.settings?.speed ?? 4,
          mediaTracking: parsed.settings?.mediaTracking ?? "N",
        },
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
      const images = normalized.elements.filter((element): element is ImageElement => element.type === "image");
      const refreshed = images.length > 0 ? new Map((await refreshImageRasters(images)).map((element) => [element.id, element])) : null;
      const elements = refreshed ? normalized.elements.map((element) => refreshed.get(element.id) ?? element) : normalized.elements;
      commit(() => ({ ...normalized, elements }));
      setSelectedIds([]);
      toast.success("Draft restored", { description: "Use Undo to go back to the label you had open." });
    } catch {
      toast.error("Saved draft is not readable");
    }
  }

  function saveAsPrintTemplate() {
    try {
      const firstText = design.elements.find((element) => element.type === "text");
      const suffix = firstText && firstText.type === "text" ? firstText.text.replace(/\{\{|\}\}/g, "").slice(0, 22) : "";
      const template = saveLabelTemplate(`${sizeName}${suffix ? ` · ${suffix}` : ""}`, design);
      toast.success(`Saved “${template.name}”`, { description: "Printing → Batch print merges CSV rows into this template." });
    } catch {
      toast.error("Could not save the print template");
    }
  }

  function newLabel() {
    commit(() => defaultDesign());
    setSelectedIds([]);
    lastCommitRef.current = null;
    toast.success("Started a new label", { description: "Use Undo to bring the old label back." });
  }

  // ------------------------------------------------------------------ multi-select align

  function alignSelection(mode: "left" | "hcenter" | "right" | "top" | "vmiddle" | "bottom") {
    const items = design.elements.filter((element) => selectedIds.includes(element.id));
    if (items.length < 2) return;
    const info = new Map(items.map((element) => [element.id, boundsOf(element, design)]));
    const minX = Math.min(...items.map((element) => element.x));
    const maxX = Math.max(...items.map((element) => element.x + info.get(element.id)!.w));
    const minY = Math.min(...items.map((element) => element.y));
    const maxY = Math.max(...items.map((element) => element.y + info.get(element.id)!.h));
    commit((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        const box = info.get(element.id);
        if (!box) return element;
        let { x, y } = element;
        if (mode === "left") x = minX;
        if (mode === "hcenter") x = Math.round((minX + maxX - box.w) / 2);
        if (mode === "right") x = Math.round(maxX - box.w);
        if (mode === "top") y = minY;
        if (mode === "vmiddle") y = Math.round((minY + maxY - box.h) / 2);
        if (mode === "bottom") y = Math.round(maxY - box.h);
        return x === element.x && y === element.y ? element : { ...element, x, y };
      }),
    }));
  }

  function distributeSelection(axis: "x" | "y") {
    const items = design.elements.filter((element) => selectedIds.includes(element.id));
    if (items.length < 3) return;
    const info = new Map(items.map((element) => [element.id, boundsOf(element, design)]));
    const sorted = [...items].sort((a, b) => (axis === "x" ? a.x - b.x : a.y - b.y));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const start = axis === "x" ? first.x : first.y;
    const end = axis === "x" ? last.x + info.get(last.id)!.w : last.y + info.get(last.id)!.h;
    const total = sorted.reduce((sum, element) => sum + (axis === "x" ? info.get(element.id)!.w : info.get(element.id)!.h), 0);
    const gap = (end - start - total) / (sorted.length - 1);
    const moves = new Map<string, number>();
    let cursor = start;
    for (const element of sorted) {
      const size = axis === "x" ? info.get(element.id)!.w : info.get(element.id)!.h;
      moves.set(element.id, Math.round(cursor));
      cursor += size + gap;
    }
    commit((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        const at = moves.get(element.id);
        if (at === undefined) return element;
        return axis === "x" ? { ...element, x: at } : { ...element, y: at };
      }),
    }));
  }

  // ------------------------------------------------------------------ keyboard

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && key === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (mod && key === "d") {
      event.preventDefault();
      duplicate();
      return;
    }
    if (mod && key === "a") {
      event.preventDefault();
      setSelectedIds(designRef.current.elements.filter((element) => !element.hidden).map((element) => element.id));
      return;
    }
    if (mod || event.altKey) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      if (selectedIds.length > 0) {
        event.preventDefault();
        removeSelected();
      }
      return;
    }
    if (event.key === "Escape") {
      setSelectedIds([]);
      return;
    }
    if (event.key.startsWith("Arrow")) {
      if (selectedIds.length === 0) return;
      event.preventDefault();
      const step = event.shiftKey ? 10 : 2;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      moveBy(selectedIds, dx, dy);
      return;
    }
    if (key === "t") spawn("text");
    if (key === "b") spawn("barcode");
    if (key === "q") spawn("qr");
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // ------------------------------------------------------------------ render

  const layersTopFirst = [...design.elements].reverse();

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

      {/* Toolbar */}
      <div className="flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-2.5">
        <SizePicker
          sizeId={design.sizeId}
          widthIn={design.widthIn}
          heightIn={design.heightIn}
          dpi={design.settings.dpi}
          onSelect={(id) => {
            const next = getLabelSize(id);
            applyDims(next.widthIn, next.heightIn, next.id);
          }}
          onCustom={(widthIn, heightIn) => applyDims(widthIn, heightIn, "custom")}
        />
        <div className="hidden w-[104px] shrink-0 xl:block">
          <Select value={String(design.settings.dpi)} onValueChange={(value) => applyDpi(value === "300" ? 300 : 203)}>
            <SelectTrigger className="h-8 w-full text-xs" aria-label="Printer resolution">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="203">203 dpi</SelectItem>
              <SelectItem value="300">300 dpi</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums 2xl:inline">
          {design.widthDots} × {design.heightDots} dots
        </span>

        <div className="min-w-0 flex-1" />

        <ToolButton label="Undo (Ctrl+Z)" onClick={undo} disabled={past.length === 0}>
          <Undo2 className="size-4" />
        </ToolButton>
        <ToolButton label="Redo (Ctrl+Y)" onClick={redo} disabled={future.length === 0}>
          <Redo2 className="size-4" />
        </ToolButton>
        <div className="mx-0.5 hidden h-4 w-px shrink-0 bg-border lg:block" />
        <ToolButton label={showGrid ? "Hide dot grid" : "Show dot grid"} active={showGrid} onClick={() => setShowGrid((value) => !value)}>
          <Square className="size-3.5" />
        </ToolButton>
        <ToolButton label={snap ? "Snap to grid and guides (Alt turns off)" : "Snap is off"} active={snap} onClick={() => setSnap((value) => !value)}>
          <Magnet className="size-4" />
        </ToolButton>
        <div className="mx-0.5 hidden h-4 w-px shrink-0 bg-border lg:block" />
        <div className="hidden shrink-0 items-center gap-0.5 lg:flex">
          <ToolButton label="Zoom out" onClick={() => nudgeZoom(-0.1)}>
            <Minus className="size-3.5" />
          </ToolButton>
          <button
            type="button"
            title="Reset zoom to 100%"
            onClick={() => setZoom(1)}
            className="h-7 w-11 rounded-md font-mono text-[11px] text-muted-foreground tabular-nums transition-colors hover:bg-accent hover:text-foreground"
          >
            {Math.round(zoom * 100)}%
          </button>
          <ToolButton label="Zoom in" onClick={() => nudgeZoom(0.1)}>
            <Plus className="size-3.5" />
          </ToolButton>
          <ToolButton label="Zoom to fit" onClick={fitView}>
            <Maximize2 className="size-3.5" />
          </ToolButton>
        </div>
        <div className="mx-0.5 hidden h-4 w-px shrink-0 bg-border sm:block" />
        <div className="flex h-8 shrink-0 items-center rounded-md border border-border p-0.5">
          <button
            type="button"
            onClick={() => setRightView("design")}
            className={cn(
              "h-6 rounded-sm px-2 text-[11px] font-medium transition-colors",
              rightView === "design" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Design
          </button>
          <button
            type="button"
            onClick={() => setRightView("zpl")}
            className={cn(
              "h-6 rounded-sm px-2 font-mono text-[11px] font-medium transition-colors",
              rightView === "zpl" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            ZPL
          </button>
        </div>
        <CommandReference />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title="Draft and templates"
              aria-label="Draft and templates"
              className="grid h-8 shrink-0 place-items-center rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Save className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>This label</DropdownMenuLabel>
            <DropdownMenuItem onSelect={saveDraft}>
              <Save className="size-3.5" />
              Save draft in this browser
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void loadDraft()}>
              <RotateCcw className="size-3.5" />
              Restore saved draft
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Templates</DropdownMenuLabel>
            <DropdownMenuItem onSelect={saveAsPrintTemplate}>
              <Layers className="size-3.5" />
              Save as print template
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={newLabel}>
              <Plus className="size-3.5" />
              Start a new label
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolButton label="Copy ZPL" onClick={() => void copyZpl()}>
          <Copy className="size-3.5" />
        </ToolButton>
        <Button size="sm" className="h-8 shrink-0 gap-1.5 px-2.5" onClick={download}>
          <Download className="size-3.5" />
          <span className="hidden xl:inline">Download .prn</span>
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Left rail: palette and layers */}
        <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-background lg:flex">
          <div className="border-b border-border p-2.5">
            <p className="mb-2 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Add to label</p>
            <div className="grid grid-cols-2 gap-1.5">
              {PALETTE.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(LABEL_DRAG_MIME, item.type);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => spawn(item.type)}
                  title={`Add ${item.label}${item.key ? ` (${item.key})` : ""}`}
                  className="flex h-8 cursor-grab items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-accent active:cursor-grabbing"
                >
                  <item.icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">Click to add, or drag it to a spot on the label.</p>
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between px-2.5 pt-2.5 pb-1">
              <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Layers</p>
              <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {visibleCount}/{design.elements.length}
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2">
              {layersTopFirst.length === 0 ? (
                <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                  No layers yet. Add a text, barcode or shape above.
                </div>
              ) : null}
              {layersTopFirst.map((element) => {
                const index = design.elements.indexOf(element);
                const isSelected = selectedIds.includes(element.id);
                const Icon = LAYER_ICONS[element.type];
                const isRenaming = renamingId === element.id;
                return (
                  <div
                    key={element.id}
                    className={cn(
                      "group flex items-center gap-0.5 rounded-md px-1 py-0.5 text-xs transition-colors",
                      isSelected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                      element.hidden && "opacity-50",
                    )}
                  >
                    {isRenaming ? (
                      <span className="flex min-w-0 flex-1 items-center gap-1.5 pl-1">
                        <Icon className="size-3.5 shrink-0" />
                        <Input
                          autoFocus
                          value={renameText}
                          aria-label="Layer name"
                          placeholder={LAYER_NAMES[element.type]}
                          onChange={(event) => setRenameText(event.target.value)}
                          onBlur={() => finishRename(true)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              finishRename(true);
                            }
                            if (event.key === "Escape") {
                              event.preventDefault();
                              finishRename(false);
                            }
                            event.stopPropagation();
                          }}
                          className="h-6 min-w-0 px-1.5 text-xs"
                        />
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={(event) => select(element.id, event.shiftKey || event.ctrlKey || event.metaKey)}
                        onDoubleClick={() => startRename(element)}
                        title="Click to select · double-click to rename"
                        className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-1 text-left"
                      >
                        <Icon className="size-3.5 shrink-0" />
                        <span className={cn("truncate", element.hidden && "line-through")}>{displayName(element)}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={element.hidden ? `Show ${displayName(element)}` : `Hide ${displayName(element)}`}
                      title={element.hidden ? "Hidden: not on the label, not in the ZPL" : "Hide this layer"}
                      onClick={() => toggleHidden(element.id)}
                      className="grid size-5 shrink-0 place-items-center rounded-sm transition-colors hover:bg-background hover:text-foreground"
                    >
                      {element.hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${displayName(element)} up`}
                      title="Bring forward"
                      disabled={index === design.elements.length - 1}
                      onClick={() => moveLayer(element.id, 1)}
                      className="grid size-5 shrink-0 place-items-center rounded-sm transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                    >
                      <ArrowUp className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${displayName(element)} down`}
                      title="Send backward"
                      disabled={index === 0}
                      onClick={() => moveLayer(element.id, -1)}
                      className="grid size-5 shrink-0 place-items-center rounded-sm transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                    >
                      <ArrowDown className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${displayName(element)}`}
                      title="Delete layer"
                      onClick={() => {
                        commit((current) => ({ ...current, elements: current.elements.filter((item) => item.id !== element.id) }));
                        setSelectedIds((ids) => ids.filter((id) => id !== element.id));
                      }}
                      className="grid size-5 shrink-0 place-items-center rounded-sm transition-colors hover:bg-background hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Canvas */}
        <div className="min-w-0 flex-1 overflow-hidden bg-muted/40">
          <LabelCanvas
            widthDots={design.widthDots}
            heightDots={design.heightDots}
            elements={design.elements}
            selectedIds={selectedIds}
            zoom={zoom}
            showGrid={showGrid}
            snap={snap}
            onSelect={(id, additive) => select(id, additive)}
            onSelectMany={(ids) => setSelectedIds(ids)}
            onGestureStart={beginGesture}
            onGestureEnd={endGesture}
            onMove={(moves) => {
              live((current) => ({
                ...current,
                elements: current.elements.map((element) => {
                  const move = moves.find((item) => item.id === element.id);
                  return move ? { ...element, x: move.x, y: move.y } : element;
                }),
              }));
            }}
            onResize={(id, patch) => {
              live((current) => ({
                ...current,
                elements: current.elements.map((element) => (element.id === id ? ({ ...element, ...patch } as LabelElement) : element)),
              }));
              if (patch.width !== undefined || patch.height !== undefined) scheduleRasterize(id);
            }}
            onTextCommit={(id, text) => updateElement(id, { text })}
            onDrop={(type, x, y) => addAt(type, x, y)}
            onDropFiles={(files, x, y) => onDropFiles(files, x, y)}
            onDuplicate={duplicate}
            onRotate={rotateSelected}
            onArrange={arrange}
            onDelete={removeSelected}
            onViewport={(w, h) => setViewport({ w, h })}
          />
        </div>

        {/* Right panel */}
        <aside className="hidden w-[284px] shrink-0 flex-col border-l border-border bg-background md:flex xl:w-[300px]">
          {rightView === "zpl" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold">ZPL II output</p>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {zpl.split("\n").length} lines · ^CI28 UTF-8
                  </p>
                </div>
                <Button variant="outline" size="sm" className="h-7 shrink-0 gap-1.5 px-2 text-xs" onClick={() => void copyZpl()}>
                  <Copy className="size-3" />
                  Copy
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-muted/40 p-3">
                <pre className="font-mono text-[11px] leading-5 whitespace-pre text-foreground select-all">{zpl}</pre>
              </div>
              <p className="shrink-0 border-t border-border px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                Send the .prn as a raw job, or paste this into Zebra Setup Utilities. ^FH escapes ^ ~ _.
              </p>
            </div>
          ) : (
            <>
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
                <p className="truncate text-xs font-semibold">
                  {selected ? `Edit ${LAYER_NAMES[selected.type].toLowerCase()}` : selectedIds.length > 1 ? `${selectedIds.length} layers selected` : "Label setup"}
                </p>
                {selectedIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="shrink-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Deselect
                  </button>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {selectedIds.length > 1 ? (
                  <Section title={`${selectedIds.length} layers`}>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Shift-click layers on the label to select more. Drag any of them to move the group.
                    </p>
                    <div className="space-y-1.5">
                      <p className="text-[11px] text-muted-foreground">Align</p>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            ["left", "Left"],
                            ["hcenter", "Centre"],
                            ["right", "Right"],
                            ["top", "Top"],
                            ["vmiddle", "Middle"],
                            ["bottom", "Bottom"],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => alignSelection(mode)}
                            className="h-7 rounded-md border border-border text-[11px] text-foreground transition-colors hover:bg-accent"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {selectedIds.length > 2 ? (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-muted-foreground">Distribute with equal gaps</p>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => distributeSelection("x")}
                            className="h-7 rounded-md border border-border text-[11px] text-foreground transition-colors hover:bg-accent"
                          >
                            Across
                          </button>
                          <button
                            type="button"
                            onClick={() => distributeSelection("y")}
                            className="h-7 rounded-md border border-border text-[11px] text-foreground transition-colors hover:bg-accent"
                          >
                            Down
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={removeSelected}
                      className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-border text-[11px] text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <Trash2 className="size-3" />
                      Delete selected layers
                    </button>
                  </Section>
                ) : selected ? (
                  <>
                    <Section title="Layer">
                      <Field label="Name">
                        <Input
                          value={selected.label ?? ""}
                          placeholder={displayName(selected)}
                          onChange={(event) => updateElement(selected.id, { label: event.target.value || undefined }, `layer:${selected.id}`)}
                          className="h-7 text-xs"
                        />
                      </Field>
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="X (dots)">
                          <NumberInput label="X in dots" value={selected.x} min={-2000} max={design.widthDots + 2000} onChange={(value) => updateElement(selected.id, { x: value }, `x:${selected.id}`)} />
                        </Field>
                        <Field label="Y (dots)">
                          <NumberInput label="Y in dots" value={selected.y} min={-2000} max={design.heightDots + 2000} onChange={(value) => updateElement(selected.id, { y: value }, `y:${selected.id}`)} />
                        </Field>
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => moveBy([selected.id], 0, -2)}
                          className="flex h-6 items-center justify-center gap-1 rounded-md border border-border text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <ArrowUp className="size-3" />
                          Forward
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBy([selected.id], 0, 2)}
                          className="flex h-6 items-center justify-center gap-1 rounded-md border border-border text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <ArrowDown className="size-3" />
                          Back
                        </button>
                      </div>
                    </Section>

                    {selected.type === "text" ? (
                      <>
                        <Section title="Content">
                          <Field label="Text">
                            <Textarea
                              rows={3}
                              value={selected.text}
                              onChange={(event) => updateElement(selected.id, { text: event.target.value }, `text:${selected.id}`)}
                              className="min-h-16 text-xs"
                            />
                          </Field>
                          <p className="text-[10px] leading-relaxed text-muted-foreground">
                            Batch tokens:{" "}
                            {BATCH_FIELDS.map((field, index) => (
                              <span key={field.key}>
                                {index > 0 ? ", " : ""}
                                <code className="rounded bg-muted px-1 font-mono text-[10px] text-foreground">{field.token}</code>
                              </span>
                            ))}
                            . Press Enter twice in a cell to add a new line.
                          </p>
                          <SwitchRow
                            label="Reverse (white on black)"
                            checked={selected.reverse}
                            onChange={(checked) => updateElement(selected.id, { reverse: checked })}
                          />
                        </Section>
                        <Section title="Type and size">
                          <Field label="Font">
                            <Select value={selected.font} onValueChange={(value) => updateElement(selected.id, { font: value as typeof selected.font })}>
                              <SelectTrigger className="h-7 w-full text-xs" aria-label="Font">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {TEXT_FONTS.map((font) => (
                                  <SelectItem key={font.value} value={font.value}>
                                    <span className="flex flex-col">
                                      <span>{font.label}</span>
                                      <span className="text-[10px] text-muted-foreground">{font.detail}</span>
                                    </span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <div className="grid grid-cols-2 gap-2">
                            <Field label="Height">
                              <NumberInput label="Character height in dots" value={selected.height} min={5} max={design.heightDots} onChange={(value) => updateElement(selected.id, { height: value }, `height:${selected.id}`)} suffix="dots" />
                            </Field>
                            <Field label="Width (0 = auto)">
                              <NumberInput label="Character width in dots" value={selected.width} min={0} max={design.widthDots} onChange={(value) => updateElement(selected.id, { width: value }, `width:${selected.id}`)} suffix="dots" />
                            </Field>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <Field label="Wrap width (0 = off)">
                              <NumberInput label="Line wrap width in dots" value={selected.blockWidth} min={0} max={design.widthDots} onChange={(value) => updateElement(selected.id, { blockWidth: value }, `block:${selected.id}`)} suffix="dots" />
                            </Field>
                            <Field label="Max lines">
                              <NumberInput label="Maximum lines" value={selected.maxLines} min={1} max={20} onChange={(value) => updateElement(selected.id, { maxLines: value }, `lines:${selected.id}`)} />
                            </Field>
                          </div>
                          <Field label="Align inside the wrap width">
                            <Select value={selected.align} onValueChange={(value) => updateElement(selected.id, { align: value as typeof selected.align })}>
                              <SelectTrigger className="h-7 w-full text-xs" aria-label="Text alignment">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="L">Left</SelectItem>
                                <SelectItem value="C">Centre</SelectItem>
                                <SelectItem value="R">Right</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field label="Rotation">{rotationSelect(selected.rotation, (value) => updateElement(selected.id, { rotation: value }))}</Field>
                        </Section>
                      </>
                    ) : null}

                    {selected.type === "barcode" ? (
                      <>
                        <Section title="Barcode">
                          <Field label="Symbology">
                            <Select
                              value={selected.symbology}
                              onValueChange={(value) => updateElement(selected.id, { symbology: value as BarcodeElement["symbology"] })}
                            >
                              <SelectTrigger className="h-7 w-full text-xs" aria-label="Symbology">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {BARCODE_SYMBOLOGIES.map((item) => (
                                  <SelectItem key={item.value} value={item.value}>
                                    <span className="flex flex-col">
                                      <span>{item.label}</span>
                                      <span className="text-[10px] text-muted-foreground">{item.hint}</span>
                                    </span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field label="Data">
                            <Textarea
                              rows={2}
                              value={selected.data}
                              onChange={(event) => updateElement(selected.id, { data: event.target.value }, `data:${selected.id}`)}
                              className="min-h-14 font-mono text-xs"
                            />
                          </Field>
                          <div className="grid grid-cols-2 gap-2">
                            <Field label="Bar height">
                              <NumberInput label="Barcode height in dots" value={selected.height} min={10} max={design.heightDots} onChange={(value) => updateElement(selected.id, { height: value }, `bheight:${selected.id}`)} suffix="dots" />
                            </Field>
                            <Field label="Module width">
                              <NumberInput label="Module width" value={selected.moduleWidth} min={1} max={10} onChange={(value) => updateElement(selected.id, { moduleWidth: value }, `module:${selected.id}`)} />
                            </Field>
                          </div>
                          {(() => {
                            const fit = barcodeFit(selected, design.widthDots, design.heightDots);
                            return (
                              <div
                                className={cn(
                                  "rounded-md border px-2 py-1.5 text-[10px] leading-relaxed",
                                  fit.fits ? "border-border text-muted-foreground" : "border-destructive/40 bg-destructive/5 text-destructive",
                                )}
                              >
                                {fit.fits ? (
                                  <>
                                    Prints at module width <span className="font-mono text-foreground">{fit.moduleWidth}</span> ·{" "}
                                    <span className="font-mono text-foreground">{fit.dots}</span> dots wide
                                    {fit.moduleWidth < selected.moduleWidth ? ` (reduced from ${selected.moduleWidth} to fit)` : ""}.
                                  </>
                                ) : (
                                  <>
                                    Needs <span className="font-mono">{fit.modules}</span> dots at 1× but only{" "}
                                    <span className="font-mono">{fit.limit}</span> dots are free. Move it left, turn it 90°, or pick a smaller symbology.
                                  </>
                                )}
                              </div>
                            );
                          })()}
                          <SwitchRow
                            label="Human-readable text"
                            hint="Prints the data below the bars."
                            checked={selected.humanReadable}
                            onChange={(checked) => updateElement(selected.id, { humanReadable: checked })}
                          />
                          <Field label="Rotation">{rotationSelect(selected.rotation, (value) => updateElement(selected.id, { rotation: value }))}</Field>
                        </Section>
                      </>
                    ) : null}

                    {selected.type === "qr" ? (
                      <Section title="QR code">
                        <Field label="Data">
                          <Textarea
                            rows={3}
                            value={selected.data}
                            onChange={(event) => updateElement(selected.id, { data: event.target.value }, `data:${selected.id}`)}
                            className="min-h-16 font-mono text-xs"
                          />
                        </Field>
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Module size">
                            <NumberInput label="QR module size" value={selected.magnification} min={1} max={30} onChange={(value) => updateElement(selected.id, { magnification: value }, `mag:${selected.id}`)} />
                          </Field>
                          <Field label="Error correction">
                            <Select value={selected.errorCorrection} onValueChange={(value) => updateElement(selected.id, { errorCorrection: value as typeof selected.errorCorrection })}>
                              <SelectTrigger className="h-7 w-full text-xs" aria-label="Error correction">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="L">L · 7% recovery</SelectItem>
                                <SelectItem value="M">M · 15% recovery</SelectItem>
                                <SelectItem value="Q">Q · 25% recovery</SelectItem>
                                <SelectItem value="H">H · 30% recovery</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>
                        <p className="text-[10px] leading-relaxed text-muted-foreground">
                          Higher recovery keeps the code readable when it is dirty or partly covered.
                        </p>
                        <Field label="Rotation">{rotationSelect(selected.rotation, (value) => updateElement(selected.id, { rotation: value }))}</Field>
                      </Section>
                    ) : null}

                    {selected.type === "box" ? (
                      <Section title="Box">
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Width">
                            <NumberInput label="Box width in dots" value={selected.width} min={2} max={design.widthDots * 2} onChange={(value) => updateElement(selected.id, { width: value }, `bw:${selected.id}`)} suffix="dots" />
                          </Field>
                          <Field label="Height">
                            <NumberInput label="Box height in dots" value={selected.height} min={2} max={design.heightDots * 2} onChange={(value) => updateElement(selected.id, { height: value }, `bh:${selected.id}`)} suffix="dots" />
                          </Field>
                          <Field label="Line thickness">
                            <NumberInput label="Box line thickness in dots" value={selected.thickness} min={1} max={40} onChange={(value) => updateElement(selected.id, { thickness: value }, `bt:${selected.id}`)} suffix="dots" />
                          </Field>
                          <Field label="Corner rounding">
                            <NumberInput label="Box corner rounding in dots" value={selected.rounding} min={0} max={100} onChange={(value) => updateElement(selected.id, { rounding: value }, `br:${selected.id}`)} suffix="dots" />
                          </Field>
                        </div>
                      </Section>
                    ) : null}

                    {selected.type === "line" ? (
                      <Section title="Line">
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Length">
                            <NumberInput label="Line length in dots" value={selected.length} min={2} max={Math.max(design.widthDots, design.heightDots) * 2} onChange={(value) => updateElement(selected.id, { length: value }, `ll:${selected.id}`)} suffix="dots" />
                          </Field>
                          <Field label="Thickness">
                            <NumberInput label="Line thickness in dots" value={selected.thickness} min={1} max={40} onChange={(value) => updateElement(selected.id, { thickness: value }, `lt:${selected.id}`)} suffix="dots" />
                          </Field>
                        </div>
                        <SwitchRow
                          label="Vertical line"
                          hint="Runs down the label instead of across."
                          checked={selected.vertical}
                          onChange={(checked) => updateElement(selected.id, { vertical: checked })}
                        />
                      </Section>
                    ) : null}

                    {selected.type === "image" ? (
                      <Section title="Image">
                        <p className="truncate rounded-md bg-muted px-2 py-1.5 text-[11px] text-muted-foreground" title={selected.name}>
                          {selected.name}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Width">
                            <NumberInput label="Image width in dots" value={selected.width} min={8} max={design.widthDots * 2} onChange={(value) => updateElement(selected.id, { width: value }, `iw:${selected.id}`)} suffix="dots" />
                          </Field>
                          <Field label="Height">
                            <NumberInput label="Image height in dots" value={selected.height} min={8} max={design.heightDots * 2} onChange={(value) => updateElement(selected.id, { height: value }, `ih:${selected.id}`)} suffix="dots" />
                          </Field>
                        </div>
                        <Field label="Black threshold">
                          <input
                            type="range"
                            aria-label="Black threshold"
                            min={0}
                            max={255}
                            step={5}
                            value={selected.threshold}
                            onChange={(event) => updateElement(selected.id, { threshold: Number(event.target.value) }, `threshold:${selected.id}`)}
                            className="w-full accent-foreground"
                          />
                        </Field>
                        <p className="text-[10px] leading-relaxed text-muted-foreground">
                          {selected.threshold} · darker pixels turn black. Drag a corner handle to resize; hold Shift to keep the shape.
                        </p>
                      </Section>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Section title="Label size">
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Width (in)">
                          <Input
                            type="number"
                            inputMode="decimal"
                            step={0.05}
                            min={0.25}
                            max={12}
                            aria-label="Label width in inches"
                            value={sizeWidth}
                            onChange={(event) => setSizeWidth(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") applyCustomInches();
                            }}
                            className="h-7 text-xs tabular-nums"
                          />
                        </Field>
                        <Field label="Height (in)">
                          <Input
                            type="number"
                            inputMode="decimal"
                            step={0.05}
                            min={0.25}
                            max={40}
                            aria-label="Label height in inches"
                            value={sizeHeight}
                            onChange={(event) => setSizeHeight(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") applyCustomInches();
                            }}
                            className="h-7 text-xs tabular-nums"
                          />
                        </Field>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={applyCustomInches}>
                          Apply size
                        </Button>
                        <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={applyRotationOfLabel} title="Swap width and height">
                          <RotateCcw className="size-3" />
                          Rotate 90°
                        </Button>
                      </div>
                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        Current: <span className="text-foreground">{sizeName}</span> ·{" "}
                        <span className="font-mono">
                          {design.widthDots} × {design.heightDots}
                        </span>{" "}
                        dots. Layers scale with the label.
                      </p>
                      <Field label="Printer resolution">
                        <Select value={String(design.settings.dpi)} onValueChange={(value) => applyDpi(value === "300" ? 300 : 203)}>
                          <SelectTrigger className="h-7 w-full text-xs" aria-label="Printer resolution">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="203">203 dpi · 8 dots/mm</SelectItem>
                            <SelectItem value="300">300 dpi · 12 dots/mm</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    </Section>

                    <Section title="Printing">
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Copies">
                          <NumberInput label="Copies" value={design.settings.copies} min={1} max={9999} onChange={(value) => updateSettings({ copies: value }, "copies")} />
                        </Field>
                        <Field label="Darkness (0–30)">
                          <NumberInput label="Darkness" value={design.settings.darkness} min={0} max={30} onChange={(value) => updateSettings({ darkness: value }, "darkness")} />
                        </Field>
                        <Field label="Speed (1–14 ips)">
                          <NumberInput label="Print speed" value={design.settings.speed} min={1} max={14} onChange={(value) => updateSettings({ speed: value }, "speed")} />
                        </Field>
                        <Field label="Media (^MN)">
                          <Select
                            value={design.settings.mediaTracking}
                            onValueChange={(value) => updateSettings({ mediaTracking: value as LabelDesign["settings"]["mediaTracking"] })}
                          >
                            <SelectTrigger className="h-7 w-full text-xs" aria-label="Media tracking">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="N">Continuous</SelectItem>
                              <SelectItem value="V">Gap / notch</SelectItem>
                              <SelectItem value="W">Web</SelectItem>
                              <SelectItem value="M">Mark</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                      </div>
                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        Lower speed or higher darkness gives a crisper, darker print. Start at 15 and 4 ips.
                      </p>
                    </Section>

                    <Section title="Tips" open={false}>
                      <ul className="list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
                        <li>Click a layer to edit it. Double-click text on the label to type in place.</li>
                        <li>Drag on empty label space to select many layers. Hold Alt to move without snapping.</li>
                        <li>Keys: T text, B barcode, Q QR · arrows nudge 2 dots (Shift: 10) · Ctrl+D duplicate · Delete removes.</li>
                        <li>Hide a layer with the eye icon. Hidden layers do not print and leave the ZPL.</li>
                        <li>Use Design → ZPL to check the exact printer commands, then Download .prn.</li>
                      </ul>
                    </Section>
                  </>
                )}
              </div>

              {/* Checks: always visible */}
              <div className="max-h-44 shrink-0 overflow-y-auto border-t border-border bg-muted/30 px-3 py-2.5">
                <p className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                  <span>Checks</span>
                  {issues.length > 0 ? (
                    <span className="font-mono tracking-normal normal-case">
                      {errorCount} error{errorCount === 1 ? "" : "s"} · {issues.length - errorCount} warning{issues.length - errorCount === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </p>
                {design.elements.length === 0 ? (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">The label is empty. Add a layer from the left rail.</p>
                ) : issues.length === 0 ? (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="size-3.5 shrink-0" />
                    Ready to print. All layers are inside the label and valid.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {issues.map((issue) => (
                      <li key={issue.key}>
                        <button
                          type="button"
                          onClick={() => {
                            if (!issue.elementId) return;
                            setSelectedIds([issue.elementId]);
                            setRightView("design");
                          }}
                          className={cn(
                            "flex w-full items-start gap-1.5 rounded-md px-1 py-0.5 text-left text-[11px] leading-snug transition-colors hover:bg-accent",
                            issue.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400",
                          )}
                        >
                          {issue.level === "error" ? (
                            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                          ) : (
                            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                          )}
                          <span className="min-w-0">
                            {issue.message}
                            {issue.hint ? <span className="block text-[10px] text-muted-foreground">{issue.hint}</span> : null}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {design.elements.length > visibleCount ? (
                  <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
                    {design.elements.length - visibleCount} hidden layer{design.elements.length - visibleCount === 1 ? "" : "s"} will not print.
                  </p>
                ) : null}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

export default LabelDesigner;
