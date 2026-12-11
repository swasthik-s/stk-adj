"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Copy,
  Italic,
  Layers,
  Minus,
  Plus,
  Save,
  Square,
  Tag,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { TemplateElementView } from "@/components/template-label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { prepareImageFile } from "@/lib/label-image";
import { TEMPLATE_SIZES, TEMPLATE_TOKENS, elementId, newTemplateElement } from "@/lib/label-template";
import type { LabelTemplate, TemplateElement, TemplateElementKind, TemplateRow } from "@/lib/label-template";
import { cn } from "@/lib/utils";

const SAMPLE_ROW = { name: "CASHEW NUTS W320", plu: "5421", price: "49.90/KG", origin: "India" };
const SAMPLE_BRAND = "AL MADINA";

/** Canvas limits in millimetres. A4 is 210 × 297 mm with a 6 mm margin. */
const MIN_W = 20;
const MAX_W = 198;
const MIN_H = 20;
const MAX_H = 285;

function round(value: number) {
  return Math.round(value * 2) / 2;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Distance in mm at which an edge jumps to a guide line. */
const SNAP_MM = 1.4;

/**
 * Find the closest guide for one axis. It tests the start, the middle and the
 * end of the element against the canvas and the other elements.
 */
function snapAxis(value: number, size: number, targets: number[], limit: number) {
  let best: { value: number; guide: number; distance: number } | null = null;
  const edges = [
    { position: value, offset: 0 },
    { position: value + size / 2, offset: size / 2 },
    { position: value + size, offset: size },
  ];
  for (const edge of edges) {
    for (const target of targets) {
      const distance = Math.abs(edge.position - target);
      if (distance <= SNAP_MM && (!best || distance < best.distance)) {
        best = { value: clamp(target - edge.offset, 0, limit), guide: target, distance };
      }
    }
  }
  if (!best) return { value: clamp(value, 0, limit), guide: null };
  return { value: round(best.value), guide: round(best.guide) };
}

type ToolContext = { s: number; W: number; H: number };

type ToolDef = {
  id: string;
  label: string;
  group: "Text" | "Shape" | "Image";
  icon: React.ComponentType<{ className?: string }>;
  kind: TemplateElementKind;
  style: (context: ToolContext) => Partial<TemplateElement>;
};

/** Every tool makes one element. The size scale follows the label width. */
const TOOL_DEFS: ToolDef[] = [
  {
    id: "heading",
    label: "Heading",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({ text: "{name}", fontSize: 20 * s, bold: true, uppercase: true, w: W * 0.84, h: 12 * s }),
  },
  {
    id: "body",
    label: "Body text",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({ text: "{name}", fontSize: 11 * s, bold: false, uppercase: false, w: W * 0.84, h: 8 * s }),
  },
  {
    id: "caption",
    label: "Caption",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({ text: "Fresh produce", fontSize: 6 * s, uppercase: true, w: W * 0.84, h: 4 * s }),
  },
  {
    id: "price",
    label: "Price",
    group: "Text",
    icon: Tag,
    kind: "text",
    style: ({ s, W }) => ({ text: "{price}", fontSize: 24 * s, bold: true, align: "center", w: W * 0.84, h: 15 * s }),
  },
  {
    id: "plu",
    label: "PLU",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({ text: "{plu}", fontSize: 10 * s, bold: true, w: W * 0.3, h: 7 * s }),
  },
  {
    id: "origin",
    label: "Origin",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({ text: "{origin}", fontSize: 8 * s, w: W * 0.5, h: 5 * s }),
  },
  {
    id: "brand",
    label: "Brand",
    group: "Text",
    icon: Type,
    kind: "text",
    style: ({ s, W }) => ({
      text: "{brand}",
      fontSize: 14 * s,
      bold: true,
      uppercase: true,
      align: "center",
      w: W * 0.84,
      h: 9 * s,
    }),
  },
  { id: "box", label: "Box", group: "Shape", icon: Square, kind: "box", style: () => ({}) },
  {
    id: "rounded",
    label: "Rounded",
    group: "Shape",
    icon: Square,
    kind: "box",
    style: ({ W, H }) => ({ w: W * 0.6, h: H * 0.2, borderWidth: 0.6, radius: 4, background: "transparent" }),
  },
  {
    id: "bar",
    label: "Colour bar",
    group: "Shape",
    icon: Square,
    kind: "box",
    style: ({ W }) => ({ w: W * 0.84, h: 5, borderWidth: 0, radius: 0, background: "#0b6b3a" }),
  },
  {
    id: "divider",
    label: "Divider",
    group: "Shape",
    icon: Minus,
    kind: "box",
    style: ({ W }) => ({ w: W * 0.84, h: 0.4, borderWidth: 0, radius: 0, background: "#111111" }),
  },
  {
    id: "vrule",
    label: "Vert. rule",
    group: "Shape",
    icon: Minus,
    kind: "box",
    style: ({ H }) => ({ w: 0.5, h: H * 0.5, borderWidth: 0, radius: 0, background: "#111111" }),
  },
  { id: "logo", label: "Logo / image", group: "Image", icon: Upload, kind: "logo", style: () => ({}) },
];

function elementName(element: TemplateElement) {
  if (element.kind === "logo") return "Logo";
  if (element.kind === "box") return element.h <= 1.2 ? "Line" : "Box";
  const text = element.text.trim();
  return text ? text.slice(0, 22) : "Text";
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{children}</p>
  );
}

function Toggle({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        "grid size-6 place-items-center rounded border transition-colors",
        active ? "border-foreground/70 bg-accent" : "border-border hover:bg-accent/60",
      )}
    >
      {children}
    </button>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 0.5,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="w-4 shrink-0 text-[10px] text-muted-foreground">{label}</span>
      <Input
        type="number"
        value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(clamp(next, min, max));
        }}
        className="h-6 px-1.5 text-[11px]"
      />
    </label>
  );
}

/**
 * Free-form label editor. The parent owns the template, so the same canvas
 * works in the Studio tab of the Labels page.
 */
export default function LabelTemplateEditor({
  draft,
  savedId,
  templates,
  dirty,
  row = SAMPLE_ROW,
  brand = SAMPLE_BRAND,
  onUpdate,
  onLoadSaved,
  onSave,
  onNew,
  onDuplicate,
  onDeleteSaved,
}: {
  draft: LabelTemplate;
  /** Id of the saved template, or "" when the canvas is not saved. */
  savedId: string;
  templates: LabelTemplate[];
  dirty: boolean;
  /** Preview data shown on the canvas. */
  row?: TemplateRow;
  brand?: string;
  /** Change the template. Updaters keep drag and keys free of stale state. */
  onUpdate: (updater: (template: LabelTemplate) => LabelTemplate) => void;
  onLoadSaved: (id: string) => void;
  onSave: () => void;
  onNew: (sizeId: string) => void;
  onDuplicate: () => void;
  onDeleteSaved: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0.8);
  const [newSize, setNewSize] = useState<string>("6up");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const clipboardRef = useRef<TemplateElement | null>(null);
  const dragRef = useRef<{
    id: string;
    mode: "move" | "resize";
    startX: number;
    startY: number;
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const selected = draft.elements.find((element) => element.id === selectedId) ?? null;
  const mmPx = (96 / 25.4) * zoom;

  function patchDraft(patch: Partial<LabelTemplate>) {
    onUpdate((current) => ({ ...current, ...patch }));
  }

  function patchElement(id: string, patch: Partial<TemplateElement>) {
    onUpdate((current) => ({
      ...current,
      elements: current.elements.map((element) => (element.id === id ? { ...element, ...patch } : element)),
    }));
  }

  /** Change the canvas size and keep every element inside it. */
  function setCanvasSize(patch: { width?: number; height?: number }) {
    onUpdate((current) => {
      const width = clamp(round(patch.width ?? current.width), MIN_W, MAX_W);
      const height = clamp(round(patch.height ?? current.height), MIN_H, MAX_H);
      const elements = current.elements.map((element) => {
        const w = Math.min(element.w, width);
        const h = Math.min(element.h, height);
        return {
          ...element,
          w,
          h,
          x: clamp(element.x, 0, Math.max(0, width - w)),
          y: clamp(element.y, 0, Math.max(0, height - h)),
        };
      });
      return { ...current, width, height, elements };
    });
  }

  /** Shrink (or grow) the canvas to the edge of the design plus a small margin. */
  function fitToDesign() {
    if (draft.elements.length === 0) return;
    const margin = 1;
    const right = Math.max(...draft.elements.map((element) => element.x + element.w));
    const bottom = Math.max(...draft.elements.map((element) => element.y + element.h));
    setCanvasSize({ width: right + margin, height: bottom + margin });
  }

  /** Add one element from a palette tool. Each click moves it down a little. */
  function addTool(tool: ToolDef) {
    const s = Math.max(0.5, Math.min(draft.width / 97, 1.6));
    const base = newTemplateElement(tool.kind, draft.width, draft.height);
    const styled = { ...base, ...tool.style({ s, W: draft.width, H: draft.height }) };
    const step = (draft.elements.length % 7) * 2;
    const element: TemplateElement = {
      ...styled,
      id: elementId(),
      x: clamp(round(base.x + step), 0, Math.max(0, draft.width - styled.w)),
      y: clamp(round(base.y + step), 0, Math.max(0, draft.height - styled.h)),
    };
    onUpdate((current) => ({ ...current, elements: [...current.elements, element] }));
    setSelectedId(element.id);
  }

  /** Copy an element and place the copy 2 mm lower and to the right. */
  function duplicateElement(source: TemplateElement) {
    const clone: TemplateElement = {
      ...source,
      id: elementId(),
      x: clamp(round(source.x + 2), 0, Math.max(0, draft.width - source.w)),
      y: clamp(round(source.y + 2), 0, Math.max(0, draft.height - source.h)),
    };
    onUpdate((current) => ({ ...current, elements: [...current.elements, clone] }));
    setSelectedId(clone.id);
  }

  function duplicateSelected() {
    if (selected) duplicateElement(selected);
  }

  function pasteElement() {
    if (clipboardRef.current) duplicateElement(clipboardRef.current);
  }

  function cycleSelection(direction: number) {
    const list = draft.elements;
    if (list.length === 0) {
      setSelectedId(null);
      return;
    }
    const index = selectedId ? list.findIndex((element) => element.id === selectedId) : -1;
    if (index < 0) {
      setSelectedId(list[direction > 0 ? 0 : list.length - 1].id);
      return;
    }
    setSelectedId(list[(index + direction + list.length) % list.length].id);
  }

  /** Move the selected element to the start, the middle or the end of the label. */
  function alignSelected(axis: "x" | "y", mode: "start" | "center" | "end") {
    if (!selected) return;
    const total = axis === "x" ? draft.width : draft.height;
    const size = axis === "x" ? selected.w : selected.h;
    const position = mode === "start" ? 0 : mode === "end" ? total - size : (total - size) / 2;
    patchElement(selected.id, axis === "x" ? { x: round(position) } : { y: round(position) });
  }

  function removeElement(id: string) {
    onUpdate((current) => ({ ...current, elements: current.elements.filter((element) => element.id !== id) }));
    setSelectedId(null);
  }

  function moveLayer(id: string, direction: number) {
    onUpdate((current) => {
      const index = current.elements.findIndex((element) => element.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.elements.length) return current;
      const elements = [...current.elements];
      [elements[index], elements[target]] = [elements[target], elements[index]];
      return { ...current, elements };
    });
  }

  function fitView() {
    const view = viewRef.current;
    if (!view) return;
    setZoom(clamp((view.clientWidth - 96) / (draft.width * (96 / 25.4)), 0.3, 2));
  }

  function beginDrag(event: React.PointerEvent, element: TemplateElement, mode: "move" | "resize") {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedId(element.id);
    setGuides(null);
    dragRef.current = {
      id: element.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      x: element.x,
      y: element.y,
      w: element.w,
      h: element.h,
    };
    window.addEventListener("pointermove", onDrag);
    window.addEventListener("pointerup", endDrag);
  }

  function onDrag(event: PointerEvent) {
    const drag = dragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const scale = canvas.getBoundingClientRect().width / draft.width;
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;

    if (drag.mode === "resize") {
      setGuides(null);
      onUpdate((current) => ({
        ...current,
        elements: current.elements.map((element) =>
          element.id !== drag.id
            ? element
            : {
                ...element,
                w: clamp(round(drag.w + dx), 2, current.width - element.x),
                h: clamp(round(drag.h + dy), 2, current.height - element.y),
              },
        ),
      }));
      return;
    }

    // Guide lines: the two label edges, the centre lines, and the edges of the other elements.
    const others = draft.elements.filter((element) => element.id !== drag.id);
    const targetX = [0, draft.width / 2, draft.width, ...others.flatMap((e) => [e.x, e.x + e.w / 2, e.x + e.w])];
    const targetY = [0, draft.height / 2, draft.height, ...others.flatMap((e) => [e.y, e.y + e.h / 2, e.y + e.h])];
    const limitX = Math.max(0, draft.width - drag.w);
    const limitY = Math.max(0, draft.height - drag.h);

    let x = clamp(round(drag.x + dx), 0, limitX);
    let y = clamp(round(drag.y + dy), 0, limitY);
    let guideX: number | null = null;
    let guideY: number | null = null;

    if (snapEnabled) {
      const snappedX = snapAxis(x, drag.w, targetX, limitX);
      const snappedY = snapAxis(y, drag.h, targetY, limitY);
      x = snappedX.value;
      y = snappedY.value;
      guideX = snappedX.guide;
      guideY = snappedY.guide;
    }
    setGuides(guideX !== null || guideY !== null ? { x: guideX, y: guideY } : null);

    onUpdate((current) => ({
      ...current,
      elements: current.elements.map((element) => (element.id === drag.id ? { ...element, x, y } : element)),
    }));
  }

  function endDrag() {
    dragRef.current = null;
    setGuides(null);
    window.removeEventListener("pointermove", onDrag);
    window.removeEventListener("pointerup", endDrag);
  }

  async function importLogo(file: File) {
    try {
      const prepared = await prepareImageFile(file);
      if (selected && selected.kind === "logo") {
        patchElement(selected.id, { src: prepared.src });
      } else {
        const element = { ...newTemplateElement("logo", draft.width, draft.height), src: prepared.src };
        onUpdate((current) => ({ ...current, elements: [...current.elements, element] }));
        setSelectedId(element.id);
      }
      toast.success("Logo added", { description: prepared.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be read");
    }
  }

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") return;
      if (target.isContentEditable) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key;
      const lower = key.toLowerCase();

      if (mod && lower === "s") {
        event.preventDefault();
        onSave();
        return;
      }
      if (mod && lower === "d" && selected) {
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (mod && lower === "c" && selected) {
        event.preventDefault();
        clipboardRef.current = { ...selected };
        return;
      }
      if (mod && lower === "v" && !event.shiftKey && clipboardRef.current) {
        event.preventDefault();
        pasteElement();
        return;
      }
      if (mod && event.shiftKey && lower === "h" && selected) {
        event.preventDefault();
        alignSelected("x", "center");
        return;
      }
      if (mod && event.shiftKey && lower === "v" && selected) {
        event.preventDefault();
        alignSelected("y", "center");
        return;
      }
      if (key === "Escape") {
        setSelectedId(null);
        return;
      }
      if (key === "Tab") {
        event.preventDefault();
        cycleSelection(event.shiftKey ? -1 : 1);
        return;
      }
      if (key === "0") {
        event.preventDefault();
        setZoom(1);
        return;
      }
      if (lower === "f") {
        event.preventDefault();
        fitView();
        return;
      }
      if (key === "+" || key === "=") {
        event.preventDefault();
        setZoom((value) => clamp(Math.round((value + 0.1) * 10) / 10, 0.2, 2));
        return;
      }
      if (key === "-") {
        event.preventDefault();
        setZoom((value) => clamp(Math.round((value - 0.1) * 10) / 10, 0.2, 2));
        return;
      }
      if (key === "[" && selected) {
        event.preventDefault();
        moveLayer(selected.id, -1);
        return;
      }
      if (key === "]" && selected) {
        event.preventDefault();
        moveLayer(selected.id, 1);
        return;
      }
      if (!selected) return;
      if (key === "Delete" || key === "Backspace") {
        event.preventDefault();
        removeElement(selected.id);
        return;
      }
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const move = moves[key];
      if (!move) return;
      event.preventDefault();
      const step = event.altKey ? 0.2 : event.shiftKey ? 2 : 0.5;
      if (mod) {
        // Ctrl with an arrow changes the size instead of the position.
        patchElement(selected.id, {
          w: clamp(round(selected.w + move[0] * step), 2, draft.width - selected.x),
          h: clamp(round(selected.h + move[1] * step), 2, draft.height - selected.y),
        });
        return;
      }
      patchElement(selected.id, {
        x: clamp(round(selected.x + move[0] * step), 0, draft.width - selected.w),
        y: clamp(round(selected.y + move[1] * step), 0, draft.height - selected.h),
      });
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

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

      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2.5">
        <Input
          value={draft.name}
          onChange={(event) => patchDraft({ name: event.target.value.slice(0, 40) })}
          aria-label="Template name"
          className="h-7 w-56 text-xs font-semibold"
          placeholder="Template name"
        />
        {dirty ? <span className="text-[10px] font-medium text-warning">Unsaved</span> : null}
        <span className="hidden rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">
          {draft.width} × {draft.height} mm
        </span>

        <div className="ml-auto flex items-center gap-1">
          <Select
            value={savedId || "none"}
            onValueChange={(value) => {
              if (value === "none") return;
              onLoadSaved(value);
            }}
          >
            <SelectTrigger className="h-7 w-44 text-[11px]" aria-label="Saved templates">
              <SelectValue placeholder="Saved templates" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none" disabled>
                {templates.length > 0 ? "Choose a template" : "No saved templates"}
              </SelectItem>
              {templates.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={newSize} onValueChange={setNewSize}>
            <SelectTrigger className="h-7 w-28 text-[11px]" aria-label="Size for a new template">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TEMPLATE_SIZES.map((size) => (
                <SelectItem key={size.id} value={size.id}>
                  {size.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => onNew(newSize)}>
            New
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={onDuplicate} aria-label="Duplicate template">
            <Copy className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={onDeleteSaved}
            disabled={!savedId}
            aria-label="Delete saved template"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button size="sm" className="h-7 gap-1.5 px-2 text-[11px]" onClick={onSave}>
            <Save className="size-3.5" />
            Save
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-52 shrink-0 flex-col overflow-y-auto border-r border-border xl:flex">
          <div className="border-b border-border p-2">
            <PanelTitle>Label size</PanelTitle>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <NumberField
                label="W"
                value={draft.width}
                min={MIN_W}
                max={MAX_W}
                onChange={(value) => setCanvasSize({ width: value })}
              />
              <NumberField
                label="H"
                value={draft.height}
                min={MIN_H}
                max={MAX_H}
                onChange={(value) => setCanvasSize({ height: value })}
              />
            </div>
            <button
              type="button"
              onClick={fitToDesign}
              className="mt-1.5 w-full rounded-md border border-border px-2 py-1.5 text-[11px] transition-colors hover:border-foreground/25 hover:bg-accent/60"
            >
              Fit to design
            </button>
            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
              Size is in mm. Fit removes the empty space around the design. Drag an element near the middle or near
              another element to see a pink guide.
            </p>
          </div>

          <div className="border-b border-border p-2">
            <PanelTitle>Tools</PanelTitle>
            {(["Text", "Shape", "Image"] as const).map((group) => (
              <div key={group} className="mt-2">
                <p className="mb-1 text-[9px] tracking-[0.08em] text-muted-foreground uppercase">{group}</p>
                <div className="grid grid-cols-2 gap-1">
                  {TOOL_DEFS.filter((tool) => tool.group === group).map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => (tool.id === "logo" ? logoRef.current?.click() : addTool(tool))}
                      title={tool.label}
                      className="flex items-center gap-1 rounded-md border border-border px-1.5 py-1 text-[10px] transition-colors hover:border-foreground/25 hover:bg-accent/60"
                    >
                      <tool.icon className="size-3 shrink-0" />
                      <span className="truncate">{tool.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
              <Layers className="size-3.5 text-muted-foreground" />
              <PanelTitle>Layers</PanelTitle>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">{draft.elements.length}</span>
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
              {[...draft.elements].reverse().map((element) => (
                <button
                  key={element.id}
                  type="button"
                  onClick={() => setSelectedId(element.id)}
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] transition-colors",
                    selectedId === element.id ? "bg-accent font-medium" : "hover:bg-accent/60",
                  )}
                >
                  <span className="w-3 shrink-0 text-[9px] uppercase text-muted-foreground">{element.kind.slice(0, 3)}</span>
                  <span className="truncate">{elementName(element)}</span>
                </button>
              ))}
            </div>
            <div className="border-t border-border p-2 text-[10px] leading-relaxed text-muted-foreground">
              Arrows move 0.5 mm · Shift 2 mm · Alt 0.2 mm · Ctrl+arrow resizes · Tab picks the next element ·
              Ctrl+D copies · [ and ] change the layer · Ctrl+Shift+H and V centre the element.
            </div>
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col bg-muted/40">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Canvas</p>
            <button
              type="button"
              onClick={() => setSnapEnabled((value) => !value)}
              aria-pressed={snapEnabled}
              title="Snap to the centre and to the other elements"
              className={cn(
                "rounded border px-1.5 py-0.5 text-[10px] transition-colors",
                snapEnabled
                  ? "border-foreground/40 bg-accent text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/60",
              )}
            >
              Snap
            </button>
            <button
              type="button"
              onClick={() => setShowGuides((value) => !value)}
              aria-pressed={showGuides}
              title="Show the centre lines"
              className={cn(
                "rounded border px-1.5 py-0.5 text-[10px] transition-colors",
                showGuides
                  ? "border-foreground/40 bg-accent text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent/60",
              )}
            >
              Centre
            </button>
            <div className="ml-auto flex items-center gap-0.5 rounded-full border border-border bg-background px-1 py-0.5">
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label="Zoom out"
                onClick={() => setZoom((value) => clamp(Math.round((value - 0.1) * 10) / 10, 0.2, 2))}
              >
                <Minus className="size-3" />
              </Button>
              <button
                type="button"
                onClick={() => setZoom(0.8)}
                title="Reset zoom"
                className="min-w-10 px-1 text-[10px] font-medium text-muted-foreground tabular-nums hover:text-foreground"
              >
                {Math.round(zoom * 100)}%
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label="Zoom in"
                onClick={() => setZoom((value) => clamp(Math.round((value + 0.1) * 10) / 10, 0.2, 2))}
              >
                <Plus className="size-3" />
              </Button>
              <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" onClick={fitView}>
                Fit
              </Button>
            </div>
          </div>

          <div ref={viewRef} className="min-h-0 flex-1 overflow-auto p-8">
            <div className="flex min-h-full items-start justify-center">
              <div style={{ width: draft.width * mmPx, height: draft.height * mmPx }}>
                <div
                  ref={canvasRef}
                  className="relative origin-top-left bg-white font-sans shadow-[0_6px_30px_rgba(0,0,0,0.18)] ring-1 ring-black/10"
                  style={{ width: `${draft.width}mm`, height: `${draft.height}mm`, transform: `scale(${zoom})` }}
                  onPointerDown={() => setSelectedId(null)}
                >
                  {showGuides ? (
                    <div className="pointer-events-none absolute inset-0 z-0">
                      <div className="absolute inset-y-0 left-1/2 w-px bg-sky-400/25" />
                      <div className="absolute inset-x-0 top-1/2 h-px bg-sky-400/25" />
                    </div>
                  ) : null}
                  {guides?.x != null ? (
                    <div
                      className="pointer-events-none absolute inset-y-0 z-30 w-px bg-fuchsia-500"
                      style={{ left: `${guides.x}mm` }}
                    />
                  ) : null}
                  {guides?.y != null ? (
                    <div
                      className="pointer-events-none absolute inset-x-0 z-30 h-px bg-fuchsia-500"
                      style={{ top: `${guides.y}mm` }}
                    />
                  ) : null}
                  {draft.elements.map((element) => (
                    <div
                      key={element.id}
                      role="presentation"
                      onPointerDown={(event) => beginDrag(event, element, "move")}
                      style={{
                        position: "absolute",
                        left: `${element.x}mm`,
                        top: `${element.y}mm`,
                        width: `${element.w}mm`,
                        height: `${element.h}mm`,
                        transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                        cursor: "move",
                        touchAction: "none",
                        outline: selectedId === element.id ? "1.5px solid #0284c7" : "1px dashed rgba(0,0,0,0.10)",
                        outlineOffset: "1px",
                      }}
                    >
                      <TemplateElementView element={element} row={row} brand={brand} bare fill />
                      {selectedId === element.id ? (
                        <div
                          role="presentation"
                          onPointerDown={(event) => beginDrag(event, element, "resize")}
                          title="Drag to resize"
                          style={{
                            position: "absolute",
                            right: "-5px",
                            bottom: "-5px",
                            width: "10px",
                            height: "10px",
                            background: "#ffffff",
                            border: "1.5px solid #0284c7",
                            borderRadius: "2px",
                            cursor: "nwse-resize",
                            zIndex: 2,
                          }}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside className="flex w-64 shrink-0 flex-col border-l border-border bg-background">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-2.5">
            <PanelTitle>Element</PanelTitle>
            {selected ? (
              <div className="flex items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label="Bring forward"
                  onClick={() => moveLayer(selected.id, 1)}
                >
                  <Plus className="size-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label="Send back"
                  onClick={() => moveLayer(selected.id, -1)}
                >
                  <Minus className="size-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 text-destructive"
                  aria-label="Delete element"
                  onClick={() => removeElement(selected.id)}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
            {!selected ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Select an element on the canvas or in the layer list. Pick a tool on the left to add one.
              </p>
            ) : (
              <>
                {selected.kind === "text" ? (
                  <div className="space-y-1.5">
                    <PanelTitle>Text</PanelTitle>
                    <textarea
                      value={selected.text}
                      onChange={(event) => patchElement(selected.id, { text: event.target.value })}
                      rows={2}
                      className="w-full resize-none rounded-md border border-input bg-transparent px-2 py-1 text-[11px] outline-none focus-visible:border-ring"
                      aria-label="Element text"
                    />
                    <div className="flex flex-wrap gap-1">
                      {TEMPLATE_TOKENS.map((item) => (
                        <button
                          key={item.token}
                          type="button"
                          title={item.label}
                          onClick={() => patchElement(selected.id, { text: `${selected.text}${item.token}` })}
                          className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground hover:bg-accent"
                        >
                          {item.token}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <NumberField
                        label="Pt"
                        value={selected.fontSize}
                        min={4}
                        max={90}
                        step={0.5}
                        onChange={(value) => patchElement(selected.id, { fontSize: value })}
                      />
                      <Toggle
                        active={selected.bold}
                        onClick={() => patchElement(selected.id, { bold: !selected.bold })}
                        title="Bold"
                      >
                        <Bold className="size-3" />
                      </Toggle>
                      <Toggle
                        active={selected.italic}
                        onClick={() => patchElement(selected.id, { italic: !selected.italic })}
                        title="Italic"
                      >
                        <Italic className="size-3" />
                      </Toggle>
                      <Toggle
                        active={selected.uppercase}
                        onClick={() => patchElement(selected.id, { uppercase: !selected.uppercase })}
                        title="Uppercase"
                      >
                        <span className="text-[10px] font-bold">AA</span>
                      </Toggle>
                    </div>
                    <div className="flex items-center gap-1">
                      {[
                        { value: "left" as const, icon: AlignLeft },
                        { value: "center" as const, icon: AlignCenter },
                        { value: "right" as const, icon: AlignRight },
                      ].map((item) => (
                        <Toggle
                          key={item.value}
                          active={selected.align === item.value}
                          onClick={() => patchElement(selected.id, { align: item.value })}
                          title={`Align ${item.value}`}
                        >
                          <item.icon className="size-3" />
                        </Toggle>
                      ))}
                      <label className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground">
                        Color
                        <input
                          type="color"
                          value={selected.color}
                          onChange={(event) => patchElement(selected.id, { color: event.target.value })}
                          aria-label="Text color"
                          className="h-5 w-8 rounded border border-border bg-transparent"
                        />
                      </label>
                    </div>
                  </div>
                ) : null}

                {selected.kind === "box" ? (
                  <div className="space-y-1.5">
                    <PanelTitle>Box</PanelTitle>
                    <div className="flex items-center gap-1.5">
                      <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        Fill
                        <input
                          type="color"
                          value={selected.background === "transparent" ? "#ffffff" : selected.background}
                          onChange={(event) => patchElement(selected.id, { background: event.target.value })}
                          aria-label="Box fill"
                          className="h-5 w-8 rounded border border-border bg-transparent"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        Edge
                        <input
                          type="color"
                          value={selected.borderColor}
                          onChange={(event) => patchElement(selected.id, { borderColor: event.target.value })}
                          aria-label="Box edge color"
                          className="h-5 w-8 rounded border border-border bg-transparent"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          patchElement(selected.id, {
                            background: selected.background === "transparent" ? "#ffffff" : "transparent",
                          })
                        }
                        className="rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                      >
                        {selected.background === "transparent" ? "Fill" : "Clear"}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <NumberField
                        label="Edge"
                        value={selected.borderWidth}
                        min={0}
                        max={6}
                        step={0.1}
                        onChange={(value) => patchElement(selected.id, { borderWidth: value })}
                      />
                      <NumberField
                        label="Rnd"
                        value={selected.radius}
                        min={0}
                        max={12}
                        step={0.5}
                        onChange={(value) => patchElement(selected.id, { radius: value })}
                      />
                    </div>
                  </div>
                ) : null}

                {selected.kind === "logo" ? (
                  <div className="space-y-1.5">
                    <PanelTitle>Logo</PanelTitle>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 w-full gap-1.5 text-[11px]"
                      onClick={() => logoRef.current?.click()}
                    >
                      <Upload className="size-3.5" />
                      {selected.src ? "Replace logo" : "Upload logo"}
                    </Button>
                    <p className="text-[10px] leading-relaxed text-muted-foreground">
                      A PNG or JPG with a clear background works best. The image keeps its shape.
                    </p>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <PanelTitle>Position</PanelTitle>
                  <div className="grid grid-cols-2 gap-1.5">
                    <NumberField
                      label="X"
                      value={selected.x}
                      min={0}
                      max={draft.width}
                      onChange={(value) => patchElement(selected.id, { x: value })}
                    />
                    <NumberField
                      label="Y"
                      value={selected.y}
                      min={0}
                      max={draft.height}
                      onChange={(value) => patchElement(selected.id, { y: value })}
                    />
                    <NumberField
                      label="W"
                      value={selected.w}
                      min={2}
                      max={draft.width}
                      onChange={(value) => patchElement(selected.id, { w: value })}
                    />
                    <NumberField
                      label="H"
                      value={selected.h}
                      min={2}
                      max={draft.height}
                      onChange={(value) => patchElement(selected.id, { h: value })}
                    />
                  </div>
                  <NumberField
                    label="Rot"
                    value={selected.rotation}
                    min={-180}
                    max={180}
                    step={1}
                    onChange={(value) => patchElement(selected.id, { rotation: value })}
                  />
                  <div className="grid grid-cols-3 gap-1 pt-0.5">
                    {([
                      { label: "Left", axis: "x" as const, mode: "start" as const, title: "Align the left edge" },
                      { label: "Mid X", axis: "x" as const, mode: "center" as const, title: "Centre across the label" },
                      { label: "Right", axis: "x" as const, mode: "end" as const, title: "Align the right edge" },
                      { label: "Top", axis: "y" as const, mode: "start" as const, title: "Align the top edge" },
                      { label: "Mid Y", axis: "y" as const, mode: "center" as const, title: "Centre down the label" },
                      { label: "Bottom", axis: "y" as const, mode: "end" as const, title: "Align the bottom edge" },
                    ]).map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        title={item.title}
                        onClick={() => alignSelected(item.axis, item.mode)}
                        className="rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-accent/60 hover:text-foreground"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
