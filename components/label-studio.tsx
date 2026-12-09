"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
import {
  EMPTY_TEMPLATES,
  TEMPLATE_SIZES,
  TEMPLATE_TOKENS,
  newTemplateElement,
  saveTemplates,
  starterTemplate,
  subscribeTemplates,
  templateSnapshot,
} from "@/lib/label-template";
import type { LabelTemplate, TemplateElement } from "@/lib/label-template";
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

export default function LabelStudioWorkspace() {
  const templates = useSyncExternalStore(subscribeTemplates, templateSnapshot, () => EMPTY_TEMPLATES);
  const [activeId, setActiveId] = useState("");
  const [draft, setDraft] = useState<LabelTemplate>(() => starterTemplate("9up"));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0.8);
  const [newSize, setNewSize] = useState<string>("9up");
  const [dirty, setDirty] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLInputElement>(null);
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
    setDraft((current) => ({ ...current, ...patch }));
    setDirty(true);
  }

  function patchElement(id: string, patch: Partial<TemplateElement>) {
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => (element.id === id ? { ...element, ...patch } : element)),
    }));
    setDirty(true);
  }

  /** Change the canvas size and keep every element inside it. */
  function setCanvasSize(patch: { width?: number; height?: number }) {
    setDraft((current) => {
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
    setDirty(true);
  }

  /** Shrink (or grow) the canvas to the edge of the design plus a small margin. */
  function fitToDesign() {
    if (draft.elements.length === 0) return;
    const margin = 1;
    const right = Math.max(...draft.elements.map((element) => element.x + element.w));
    const bottom = Math.max(...draft.elements.map((element) => element.y + element.h));
    setCanvasSize({ width: right + margin, height: bottom + margin });
  }

  function addElement(kind: "text" | "box" | "line" | "logo") {
    const base = newTemplateElement(kind === "line" ? "box" : kind, draft.width, draft.height);
    const element =
      kind === "line"
        ? { ...base, y: round(draft.height / 2), w: Math.round(draft.width * 0.8), h: 0.6, background: "#111111" }
        : base;
    setDraft((current) => ({ ...current, elements: [...current.elements, element] }));
    setSelectedId(element.id);
    setDirty(true);
  }

  function removeElement(id: string) {
    setDraft((current) => ({ ...current, elements: current.elements.filter((element) => element.id !== id) }));
    setSelectedId(null);
    setDirty(true);
  }

  function moveLayer(id: string, direction: number) {
    setDraft((current) => {
      const index = current.elements.findIndex((element) => element.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.elements.length) return current;
      const elements = [...current.elements];
      [elements[index], elements[target]] = [elements[target], elements[index]];
      return { ...current, elements };
    });
    setDirty(true);
  }

  function save() {
    const name = draft.name.trim() || "Untitled template";
    const next: LabelTemplate = { ...draft, name, updatedAt: Date.now() };
    const list = templates.some((template) => template.id === next.id)
      ? templates.map((template) => (template.id === next.id ? next : template))
      : [...templates, next];
    try {
      saveTemplates(list);
    } catch {
      toast.error("Template could not be saved", {
        description: "Browser storage is full. Remove a logo or an old template.",
      });
      return;
    }
    setDraft(next);
    setActiveId(next.id);
    setDirty(false);
    toast.success("Template saved", { description: `${name} · ${next.width} × ${next.height} mm` });
  }

  function startNew() {
    const fresh = starterTemplate(newSize);
    setDraft(fresh);
    setActiveId("");
    setSelectedId(null);
    setDirty(false);
  }

  function duplicate() {
    const copy: LabelTemplate = {
      ...structuredClone(draft),
      id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      name: `${draft.name.trim() || "Template"} copy`,
      updatedAt: Date.now(),
    };
    setDraft(copy);
    setActiveId("");
    setSelectedId(null);
    setDirty(true);
  }

  function removeSaved() {
    if (!activeId) return;
    const list = templates.filter((template) => template.id !== activeId);
    try {
      saveTemplates(list);
    } catch {
      toast.error("The saved list could not be changed");
      return;
    }
    setActiveId("");
    setDirty(true);
    toast.success("Saved template deleted", { description: "The canvas copy stays, so you can save it again." });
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

    setDraft((current) => {
      const elements = current.elements.map((element) => {
        if (element.id !== drag.id) return element;
        if (drag.mode === "resize") {
          return {
            ...element,
            w: clamp(round(drag.w + dx), 2, current.width - element.x),
            h: clamp(round(drag.h + dy), 2, current.height - element.y),
          };
        }
        const x = clamp(round(drag.x + dx), 0, current.width - element.w);
        const y = clamp(round(drag.y + dy), 0, current.height - element.h);
        const snappedX = Math.abs(x + element.w / 2 - current.width / 2) < 1.2 ? round((current.width - element.w) / 2) : x;
        const snappedY = Math.abs(y + element.h / 2 - current.height / 2) < 1.2 ? round((current.height - element.h) / 2) : y;
        return { ...element, x: snappedX, y: snappedY };
      });
      return { ...current, elements };
    });
    setDirty(true);
  }

  function endDrag() {
    dragRef.current = null;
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
        setDraft((current) => ({ ...current, elements: [...current.elements, element] }));
        setSelectedId(element.id);
        setDirty(true);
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
      if (!selected) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeElement(selected.id);
        return;
      }
      const step = event.shiftKey ? 2 : 0.5;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const move = moves[event.key];
      if (move) {
        event.preventDefault();
        patchElement(selected.id, {
          x: clamp(round(selected.x + move[0]), 0, draft.width - selected.w),
          y: clamp(round(selected.y + move[1]), 0, draft.height - selected.h),
        });
      }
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
            value={activeId || "none"}
            onValueChange={(value) => {
              if (value === "none") return;
              const template = templates.find((entry) => entry.id === value);
              if (!template) return;
              setDraft(structuredClone(template));
              setActiveId(template.id);
              setSelectedId(null);
              setDirty(false);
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
          <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={startNew}>
            New
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={duplicate} aria-label="Duplicate template">
            <Copy className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={removeSaved}
            disabled={!activeId}
            aria-label="Delete saved template"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button size="sm" className="h-7 gap-1.5 px-2 text-[11px]" onClick={save}>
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
              Size is in mm. Fit removes the empty space around the design.
            </p>
          </div>

          <div className="border-b border-border p-2">
            <PanelTitle>Add</PanelTitle>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {[
                { kind: "text" as const, label: "Text", icon: Type },
                { kind: "box" as const, label: "Box", icon: Square },
                { kind: "line" as const, label: "Line", icon: Minus },
                { kind: "logo" as const, label: "Logo", icon: Upload },
              ].map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => (item.kind === "logo" ? logoRef.current?.click() : addElement(item.kind))}
                  className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-[11px] transition-colors hover:border-foreground/25 hover:bg-accent/60"
                >
                  <item.icon className="size-3.5" />
                  {item.label}
                </button>
              ))}
            </div>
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
              Drag on the label to move. Drag the corner square to resize. Arrow keys nudge. Delete removes.
            </div>
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col bg-muted/40">
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3">
            <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Canvas</p>
            <div className="flex items-center gap-0.5 rounded-full border border-border bg-background px-1 py-0.5">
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
                  <div className="pointer-events-none absolute inset-0 z-0">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-sky-400/25" />
                    <div className="absolute inset-x-0 top-1/2 h-px bg-sky-400/25" />
                  </div>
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
                      <TemplateElementView element={element} row={SAMPLE_ROW} brand={SAMPLE_BRAND} bare fill />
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
                Select an element on the canvas or in the layer list. Add text, a box, a line or the logo.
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
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
