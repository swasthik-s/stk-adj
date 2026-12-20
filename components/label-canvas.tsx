"use client";

import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { ArrowDown, ArrowUp, Copy, RotateCw, Trash2 } from "lucide-react";
import QRCode from "qrcode";

import { barcodeFit } from "@/lib/zpl";
import type { BarcodeElement, BarcodeSymbology, ElementPatch, ElementType, LabelElement, Rotation } from "@/lib/zpl";
import { cn } from "@/lib/utils";

export const LABEL_DRAG_MIME = "application/x-stk-label-element";

const JS_BARCODE_FORMATS: Partial<Record<BarcodeSymbology, string>> = {
  code128: "CODE128",
  code39: "CODE39",
  ean13: "EAN13",
  upca: "UPC",
  i2of5: "ITF",
};

export function isBarcodeDataValid(symbology: BarcodeSymbology, data: string) {
  switch (symbology) {
    case "ean13":
      return /^\d{12,13}$/.test(data);
    case "upca":
      return /^\d{11,12}$/.test(data);
    case "i2of5":
      return /^\d+$/.test(data) && data.length % 2 === 0;
    case "code39":
      return /^[0-9A-Z\-. $/+%]+$/.test(data);
    case "datamatrix":
    case "pdf417":
      return data.length > 0;
    default:
      return data.length > 0;
  }
}

type HandleDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Guide = { axis: "x" | "y"; at: number };

const HANDLES: Record<ElementType, HandleDir[]> = {
  box: ["nw", "n", "ne", "e", "se", "s", "sw", "w"],
  image: ["nw", "n", "ne", "e", "se", "s", "sw", "w"],
  text: ["e", "s", "se"],
  barcode: ["e", "s", "se"],
  qr: ["se"],
  line: ["e"],
};

const HANDLE_POS: Record<HandleDir, string> = {
  nw: "-left-1.5 -top-1.5 cursor-nwse-resize",
  n: "left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize",
  ne: "-right-1.5 -top-1.5 cursor-nesw-resize",
  e: "-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
  se: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
  s: "left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize",
  sw: "-left-1.5 -bottom-1.5 cursor-nesw-resize",
  w: "-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
};

const HANDLE_LABEL: Record<HandleDir, string> = {
  n: "Resize from top",
  s: "Resize from bottom",
  e: "Resize from right",
  w: "Resize from left",
  ne: "Resize from top right",
  nw: "Resize from top left",
  se: "Resize from bottom right",
  sw: "Resize from bottom left",
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function rotationStyle(rotation: Rotation): React.CSSProperties {
  if (rotation === "N") return {};
  const degrees = rotation === "R" ? 90 : rotation === "B" ? -90 : 180;
  return { transform: `rotate(${degrees}deg)`, transformOrigin: "top left" };
}

/** Convert a screen-space drag into the element's own axes for rotated elements. */
function toLocal(rotation: Rotation, dx: number, dy: number) {
  switch (rotation) {
    case "R":
      return { dx: dy, dy: -dx };
    case "I":
      return { dx: -dx, dy: -dy };
    case "B":
      return { dx: -dy, dy: dx };
    default:
      return { dx, dy };
  }
}

function elementRotation(element: LabelElement): Rotation {
  return "rotation" in element ? element.rotation : "N";
}

/** Approximate the on-label footprint in dots. Used for snapping and guides. */
function footprint(element: LabelElement, widthDots: number, heightDots: number, measuredWidth?: number) {
  switch (element.type) {
    case "box":
    case "image":
      return { w: element.width, h: element.height };
    case "text": {
      const lines = element.text.split("\n");
      const longest = Math.max(...lines.map((line) => line.length), 1);
      const est = longest * element.height * 0.62;
      return { w: element.blockWidth > 0 ? element.blockWidth : Math.max(8, measuredWidth ?? est), h: element.height };
    }
    case "barcode":
      return { w: barcodeFit(element, widthDots, heightDots).dots, h: element.height };
    case "qr":
      return { w: element.magnification * 25, h: element.magnification * 25 };
    case "line":
      return { w: element.vertical ? element.thickness : element.length, h: element.vertical ? element.length : element.thickness };
  }
}

function BarcodeGraphic({
  element,
  zoom,
  widthDots,
  heightDots,
}: {
  element: BarcodeElement;
  zoom: number;
  widthDots: number;
  heightDots: number;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const format = JS_BARCODE_FORMATS[element.symbology];
  const valid = isBarcodeDataValid(element.symbology, element.data);
  // Same module width the printer gets, so the preview matches the label.
  const fit = barcodeFit(element, widthDots, heightDots);

  useEffect(() => {
    if (!svgRef.current || !format || !valid) return;
    try {
      JsBarcode(svgRef.current, element.data, {
        format,
        width: Math.max(1, Math.round(fit.moduleWidth * zoom)),
        height: Math.max(12, Math.round(element.height * zoom)),
        displayValue: element.humanReadable,
        fontSize: Math.max(7, Math.round(12 * zoom)),
        margin: 0,
        background: "#ffffff",
        lineColor: "#000000",
        valid: () => undefined,
      });
    } catch {
      // Invalid payloads are reported in the inspector; leave the preview blank.
    }
  }, [element.data, element.height, element.humanReadable, fit.moduleWidth, format, valid, zoom]);

  if (!format) {
    return (
      <div
        className="flex items-center justify-center border border-black/60 bg-[repeating-linear-gradient(45deg,#000_0_2px,#fff_2px_5px)] text-[9px] font-medium tracking-wide text-black"
        style={{
          width: Math.max(40, Math.round(fit.dots * zoom)),
          height: Math.max(24, element.height * zoom),
        }}
      >
        <span className="bg-white px-1">{element.symbology === "datamatrix" ? "DATA MATRIX" : "PDF417"}</span>
      </div>
    );
  }

  return <svg ref={svgRef} className={cn(!valid && "opacity-30")} />;
}

function QrGraphic({
  data,
  magnification,
  errorCorrection,
  zoom,
}: {
  data: string;
  magnification: number;
  errorCorrection: "L" | "M" | "Q" | "H";
  zoom: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = Math.max(32, Math.round(magnification * 25 * zoom));

  useEffect(() => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    QRCode.toCanvas(canvas, data.length > 0 ? data : " ", { width: size, margin: 0, errorCorrectionLevel: errorCorrection }).catch(() => {
      const context = canvas.getContext("2d");
      context?.clearRect(0, 0, canvas.width, canvas.height);
    });
  }, [data, errorCorrection, size]);

  return <canvas ref={canvasRef} width={size} height={size} />;
}

type DragState = {
  primaryId: string;
  ids: string[];
  startX: number;
  startY: number;
  origins: Record<string, { x: number; y: number }>;
  primary: LabelElement;
  size: { w: number; h: number };
  moved: boolean;
};

type ResizeState = {
  dir: HandleDir;
  id: string;
  startX: number;
  startY: number;
  element: LabelElement;
  size: { w: number; h: number };
  moved: boolean;
};

type MarqueeState = { startX: number; startY: number; additive: boolean; x0: number; y0: number };

export function LabelCanvas({
  widthDots,
  heightDots,
  elements,
  selectedIds,
  zoom,
  showGrid,
  snap,
  onSelect,
  onSelectMany,
  onGestureStart,
  onGestureEnd,
  onMove,
  onResize,
  onTextCommit,
  onDrop,
  onDropFiles,
  onDuplicate,
  onRotate,
  onArrange,
  onDelete,
  onViewport,
}: {
  widthDots: number;
  heightDots: number;
  elements: LabelElement[];
  selectedIds: string[];
  zoom: number;
  showGrid: boolean;
  snap: boolean;
  onSelect: (id: string | null, additive?: boolean) => void;
  onSelectMany: (ids: string[]) => void;
  onGestureStart: () => void;
  onGestureEnd: () => void;
  onMove: (moves: Array<{ id: string; x: number; y: number }>) => void;
  onResize: (id: string, patch: ElementPatch) => void;
  onTextCommit: (id: string, text: string) => void;
  onDrop: (type: ElementType, x: number, y: number) => void;
  onDropFiles: (files: File[], x: number, y: number) => void;
  onDuplicate: () => void;
  onRotate: () => void;
  onArrange: (direction: "up" | "down") => void;
  onDelete: () => void;
  onViewport?: (width: number, height: number) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const marqueeRef = useRef<MarqueeState | null>(null);
  const cancelEditRef = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");

  // Report the visible canvas area so the designer can zoom to fit.
  useEffect(() => {
    const node = scrollerRef.current;
    if (!node || !onViewport) return;
    const report = () => onViewport(node.clientWidth, node.clientHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [onViewport]);

  function measuredWidth(id: string) {
    const node = measureRef.current.get(id);
    return node ? node.offsetWidth / zoom : undefined;
  }

  function sizeOf(element: LabelElement) {
    return footprint(element, widthDots, heightDots, measuredWidth(element.id));
  }

  function beginDrag(event: React.PointerEvent<HTMLDivElement>, element: LabelElement) {
    if (event.button !== 0 || editingId === element.id) return;
    event.stopPropagation();
    event.preventDefault();
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    let ids = selectedIds;
    if (additive) {
      if (selectedIds.includes(element.id)) {
        onSelectMany(selectedIds.filter((id) => id !== element.id));
        return;
      }
      ids = [...selectedIds, element.id];
      onSelectMany(ids);
    } else if (!selectedIds.includes(element.id)) {
      ids = [element.id];
      onSelect(element.id);
    }
    const origins: Record<string, { x: number; y: number }> = {};
    for (const item of elements) {
      if (ids.includes(item.id)) origins[item.id] = { x: item.x, y: item.y };
    }
    dragRef.current = {
      primaryId: element.id,
      ids: ids.filter((id) => origins[id]),
      startX: event.clientX,
      startY: event.clientY,
      origins,
      primary: element,
      size: sizeOf(element),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event: React.PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state) return;
    const rawDx = (event.clientX - state.startX) / zoom;
    const rawDy = (event.clientY - state.startY) / zoom;
    if (!state.moved) {
      if (Math.abs(rawDx) < 1 && Math.abs(rawDy) < 1) return;
      state.moved = true;
      onGestureStart();
    }
    const local = toLocal(elementRotation(state.primary), rawDx, rawDy);
    const origin = state.origins[state.primaryId];
    let nx = origin.x + local.dx;
    let ny = origin.y + local.dy;
    const nextGuides: Guide[] = [];

    if (event.altKey || !snap) {
      nx = Math.round(clamp(nx, 0, widthDots - state.size.w));
      ny = Math.round(clamp(ny, 0, heightDots - state.size.h));
    } else {
      // Grid first (2 dots), then smart guides against the label and other elements.
      nx = Math.round(clamp(nx, 0, widthDots - state.size.w) / 2) * 2;
      ny = Math.round(clamp(ny, 0, heightDots - state.size.h) / 2) * 2;
      const threshold = 5;
      const xTargets = [nx, nx + state.size.w / 2, nx + state.size.w];
      const yTargets = [ny, ny + state.size.h / 2, ny + state.size.h];
      const xLines = [0, widthDots / 2, widthDots];
      const yLines = [0, heightDots / 2, heightDots];
      for (const other of elements) {
        if (other.hidden || state.ids.includes(other.id)) continue;
        const s = sizeOf(other);
        xLines.push(other.x, other.x + s.w / 2, other.x + s.w);
        yLines.push(other.y, other.y + s.h / 2, other.y + s.h);
      }
      let bestX: { delta: number; at: number } | null = null;
      for (const target of xTargets) {
        for (const line of xLines) {
          const delta = line - target;
          if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
            bestX = { delta, at: line };
          }
        }
      }
      let bestY: { delta: number; at: number } | null = null;
      for (const target of yTargets) {
        for (const line of yLines) {
          const delta = line - target;
          if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
            bestY = { delta, at: line };
          }
        }
      }
      if (bestX) {
        nx += bestX.delta;
        nextGuides.push({ axis: "x", at: bestX.at });
      }
      if (bestY) {
        ny += bestY.delta;
        nextGuides.push({ axis: "y", at: bestY.at });
      }
      nx = clamp(nx, 0, widthDots - state.size.w);
      ny = clamp(ny, 0, heightDots - state.size.h);
    }

    const dx = nx - origin.x;
    const dy = ny - origin.y;
    setGuides(nextGuides);
    onMove(
      state.ids.map((id) => {
        const from = state.origins[id];
        return {
          id,
          x: Math.round(clamp(from.x + dx, 0, Math.max(0, widthDots - 8))),
          y: Math.round(clamp(from.y + dy, 0, Math.max(0, heightDots - 8))),
        };
      }),
    );
  }

  function endDrag() {
    const state = dragRef.current;
    dragRef.current = null;
    setGuides([]);
    if (state?.moved) onGestureEnd();
  }

  function beginResize(event: React.PointerEvent<HTMLButtonElement>, element: LabelElement, dir: HandleDir) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    resizeRef.current = {
      dir,
      id: element.id,
      startX: event.clientX,
      startY: event.clientY,
      element,
      size: sizeOf(element),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function resizeMove(event: React.PointerEvent<HTMLButtonElement>) {
    const state = resizeRef.current;
    if (!state) return;
    const element = state.element;
    const local = toLocal(elementRotation(element), (event.clientX - state.startX) / zoom, (event.clientY - state.startY) / zoom);
    if (!state.moved) {
      if (Math.abs(local.dx) < 0.5 && Math.abs(local.dy) < 0.5) return;
      state.moved = true;
      onGestureStart();
    }
    const round = event.altKey || !snap ? (value: number) => Math.round(value) : (value: number) => Math.round(value / 2) * 2;
    const { dir, size } = state;
    const x0 = element.x;
    const y0 = element.y;
    let nx = x0;
    let ny = y0;
    let nw = size.w + (dir.includes("e") ? local.dx : 0) - (dir.includes("w") ? local.dx : 0);
    let nh = size.h + (dir.includes("s") ? local.dy : 0) - (dir.includes("n") ? local.dy : 0);
    if (dir.includes("w")) nx = x0 + (size.w - nw);
    if (dir.includes("n")) ny = y0 + (size.h - nh);
    nw = round(nw);
    nh = round(nh);
    if (dir.includes("w")) nx = x0 + (size.w - nw);
    if (dir.includes("n")) ny = y0 + (size.h - nh);

    switch (element.type) {
      case "box": {
        const width = clamp(nw, 4, widthDots - nx);
        const height = clamp(nh, 4, heightDots - ny);
        onResize(element.id, {
          x: Math.round(clamp(nx, 0, widthDots - 4)),
          y: Math.round(clamp(ny, 0, heightDots - 4)),
          width: Math.round(width),
          height: Math.round(height),
        });
        break;
      }
      case "image": {
        const corner = dir.length === 2;
        if (corner && !event.shiftKey && size.w > 0 && size.h > 0) {
          // Keep logos in proportion unless Shift asks for a free resize.
          const ratio = size.w / size.h;
          if (nw / Math.max(nh, 1) > ratio) nh = Math.round(nw / ratio);
          else nw = Math.round(nh * ratio);
          if (dir.includes("w")) nx = x0 + (size.w - nw);
          if (dir.includes("n")) ny = y0 + (size.h - nh);
        }
        onResize(element.id, {
          x: Math.round(clamp(nx, 0, widthDots - 8)),
          y: Math.round(clamp(ny, 0, heightDots - 8)),
          width: Math.round(clamp(nw, 8, widthDots - clamp(nx, 0, widthDots - 8))),
          height: Math.round(clamp(nh, 8, heightDots - clamp(ny, 0, heightDots - 8))),
        });
        break;
      }
      case "text": {
        const patch: ElementPatch = {};
        if (dir.includes("e")) patch.blockWidth = Math.round(clamp(nw, 8, widthDots - element.x));
        if (dir.includes("s")) patch.height = Math.round(clamp(nh, 6, heightDots - element.y));
        onResize(element.id, patch);
        break;
      }
      case "barcode": {
        const patch: ElementPatch = {};
        if (dir.includes("e") && size.w > 0) {
          patch.moduleWidth = Math.round(clamp((nw / size.w) * element.moduleWidth, 1, 10));
        }
        if (dir.includes("s")) patch.height = Math.round(clamp(nh, 10, heightDots - element.y));
        onResize(element.id, patch);
        break;
      }
      case "qr": {
        const magnification = Math.round(clamp((nh / Math.max(size.h, 1)) * element.magnification, 1, 20));
        onResize(element.id, { magnification: Math.max(1, magnification) });
        break;
      }
      case "line": {
        const length = Math.round(clamp(element.vertical ? nh : nw, 4, element.vertical ? heightDots - element.y : widthDots - element.x));
        onResize(element.id, { length });
        break;
      }
    }
  }

  function endResize() {
    const state = resizeRef.current;
    resizeRef.current = null;
    if (state?.moved) onGestureEnd();
  }

  function beginMarquee(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    event.preventDefault();
    const rect = sheet.getBoundingClientRect();
    const x = (event.clientX - rect.left) / zoom;
    const y = (event.clientY - rect.top) / zoom;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    marqueeRef.current = { startX: event.clientX, startY: event.clientY, additive, x0: x, y0: y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function marqueeMove(event: React.PointerEvent<HTMLDivElement>) {
    const state = marqueeRef.current;
    if (!state) return;
    const dx = (event.clientX - state.startX) / zoom;
    const dy = (event.clientY - state.startY) / zoom;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      setMarquee(null);
      return;
    }
    setMarquee({
      left: Math.min(state.x0, state.x0 + dx) * zoom,
      top: Math.min(state.y0, state.y0 + dy) * zoom,
      width: Math.abs(dx) * zoom,
      height: Math.abs(dy) * zoom,
    });
  }

  function endMarquee(event: React.PointerEvent<HTMLDivElement>) {
    const state = marqueeRef.current;
    marqueeRef.current = null;
    setMarquee(null);
    if (!state) return;
    const dx = (event.clientX - state.startX) / zoom;
    const dy = (event.clientY - state.startY) / zoom;
    if (Math.abs(dx) < 2 || Math.abs(dy) < 2) {
      if (!state.additive) onSelect(null);
      return;
    }
    const left = Math.min(state.x0, state.x0 + dx);
    const right = Math.max(state.x0, state.x0 + dx);
    const top = Math.min(state.y0, state.y0 + dy);
    const bottom = Math.max(state.y0, state.y0 + dy);
    const hits = elements
      .filter((element) => {
        if (element.hidden) return false;
        const s = sizeOf(element);
        return element.x < right && element.x + s.w > left && element.y < bottom && element.y + s.h > top;
      })
      .map((element) => element.id);
    if (state.additive) onSelectMany(Array.from(new Set([...selectedIds, ...hits])));
    else onSelectMany(hits);
  }

  function commitEdit() {
    const id = editingId;
    setEditingId(null);
    if (!id || cancelEditRef.current) {
      cancelEditRef.current = false;
      return;
    }
    const element = elements.find((item) => item.id === id);
    if (element && element.type === "text" && element.text !== draftText) onTextCommit(id, draftText);
  }

  function drop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const sheet = sheetRef.current;
    if (!sheet) return;
    const rect = sheet.getBoundingClientRect();
    const snapValue = (value: number, max: number) =>
      Math.min(Math.max(0, Math.round(value / 2) * 2), Math.max(0, Math.round(max)));
    const x = snapValue((event.clientX - rect.left) / zoom, widthDots - 8);
    const y = snapValue((event.clientY - rect.top) / zoom, heightDots - 8);

    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      onDropFiles(files, x, y);
      return;
    }

    const type = event.dataTransfer.getData(LABEL_DRAG_MIME) as ElementType;
    if (!type) return;
    onDrop(type, x, y);
  }

  const primary = selectedIds.length === 1 ? elements.find((element) => element.id === selectedIds[0]) ?? null : null;

  return (
    <div
      ref={scrollerRef}
      className="relative h-full overflow-auto bg-muted/40 p-6 sm:p-8"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onSelect(null);
          commitEdit();
        }
      }}
      role="presentation"
    >
      <div className="mx-auto flex w-fit flex-col items-center">
        <div
          ref={sheetRef}
          className={cn(
            "relative touch-none bg-white text-black shadow-[0_1px_2px_rgba(0,0,0,0.08),0_18px_40px_-18px_rgba(0,0,0,0.35)] ring-1 ring-black/10 transition-shadow select-none",
            dragOver && "ring-2 ring-blue-500",
          )}
          style={{
            width: Math.round(widthDots * zoom),
            height: Math.round(heightDots * zoom),
            backgroundImage: showGrid
              ? "radial-gradient(circle, rgba(0,0,0,0.14) 1px, transparent 1px)"
              : undefined,
            backgroundSize: showGrid ? `${Math.max(6, Math.round(16 * zoom))}px ${Math.max(6, Math.round(16 * zoom))}px` : undefined,
          }}
          onPointerDown={beginMarquee}
          onPointerMove={marqueeMove}
          onPointerUp={endMarquee}
          onPointerCancel={() => {
            marqueeRef.current = null;
            setMarquee(null);
          }}
          onDragOver={(event) => {
            const hasElement = event.dataTransfer.types.includes(LABEL_DRAG_MIME);
            const hasFiles = Array.from(event.dataTransfer.types).includes("Files");
            if (!hasElement && !hasFiles) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={drop}
        >
          {elements.map((element) => {
            if (element.hidden) return null;
            const selected = selectedIds.includes(element.id);
            const editing = editingId === element.id;
            const rotation = elementRotation(element);
            // Content is clipped to the label edge, exactly as the printer crops it.
            const clip = {
              maxWidth: Math.max(8, Math.round((widthDots - element.x) * zoom)),
              maxHeight: Math.max(8, Math.round((heightDots - element.y) * zoom)),
            };
            const handles: HandleDir[] =
              element.type === "line" ? [element.vertical ? "s" : "e"] : HANDLES[element.type];
            return (
              <div
                key={element.id}
                onPointerDown={(event) => beginDrag(event, element)}
                onPointerMove={drag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onDoubleClick={(event) => {
                  if (element.type !== "text") return;
                  event.stopPropagation();
                  cancelEditRef.current = false;
                  onSelect(element.id);
                  setDraftText(element.text);
                  setEditingId(element.id);
                }}
                className={cn(
                  "absolute cursor-move touch-none select-none",
                  selected ? "z-10 outline-2 outline-offset-2 outline-blue-600" : "hover:outline-1 hover:outline-offset-2 hover:outline-blue-400/70",
                )}
                style={{
                  left: Math.round(element.x * zoom),
                  top: Math.round(element.y * zoom),
                  ...rotationStyle(rotation),
                }}
              >
                <div
                  ref={(node) => {
                    if (node) measureRef.current.set(element.id, node);
                    else measureRef.current.delete(element.id);
                  }}
                  className="overflow-hidden"
                  style={clip}
                >
                  {element.type === "text" && editing ? (
                    <textarea
                      autoFocus
                      value={draftText}
                      onChange={(event) => setDraftText(event.target.value)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onBlur={commitEdit}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Escape") {
                          cancelEditRef.current = true;
                          event.currentTarget.blur();
                        } else if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                      }}
                      className="block resize-none overflow-hidden bg-transparent font-sans leading-none outline-none"
                      style={{
                        fontSize: Math.max(8, element.height * zoom),
                        width: element.blockWidth > 0 ? element.blockWidth * zoom : Math.max(24, (measuredWidth(element.id) ?? 24) + 16),
                        whiteSpace: element.blockWidth > 0 ? "pre-wrap" : "pre",
                        fontWeight: element.font === "0" ? 600 : 700,
                        textAlign: element.align === "C" ? "center" : element.align === "R" ? "right" : "left",
                        ...(element.reverse ? { background: "#000", color: "#fff" } : {}),
                      }}
                    />
                  ) : null}

                  {element.type === "text" && !editing ? (
                    <span
                      className={cn(
                        "block font-sans leading-none whitespace-pre",
                        element.reverse ? "bg-black text-white" : "text-black",
                      )}
                      style={{
                        fontSize: Math.max(8, element.height * zoom),
                        fontWeight: element.font === "0" ? 600 : 700,
                        width: element.blockWidth > 0 ? Math.max(8, element.blockWidth * zoom) : undefined,
                        whiteSpace: element.blockWidth > 0 ? "pre-wrap" : "pre",
                        wordBreak: element.blockWidth > 0 ? "break-word" : undefined,
                        textAlign: element.align === "C" ? "center" : element.align === "R" ? "right" : "left",
                      }}
                    >
                      {element.text}
                    </span>
                  ) : null}

                  {element.type === "barcode" ? (
                    <BarcodeGraphic element={element} zoom={zoom} widthDots={widthDots} heightDots={heightDots} />
                  ) : null}

                  {element.type === "qr" ? (
                    <QrGraphic
                      data={element.data}
                      magnification={element.magnification}
                      errorCorrection={element.errorCorrection}
                      zoom={zoom}
                    />
                  ) : null}

                  {element.type === "image" ? (
                    element.bitmap ? (
                      // 1-bit preview: exactly the dots sent in ^GFA.
                      <img
                        src={element.bitmap.preview}
                        alt={element.name}
                        draggable={false}
                        className="block select-none"
                        style={{
                          width: Math.max(1, Math.round(element.width * zoom)),
                          height: Math.max(1, Math.round(element.height * zoom)),
                          imageRendering: "pixelated",
                        }}
                      />
                    ) : (
                      <div
                        className="grid place-items-center rounded-sm border border-dashed border-black/30 bg-white/70 text-[10px] text-black/50"
                        style={{ width: Math.max(8, element.width * zoom), height: Math.max(8, element.height * zoom) }}
                      >
                        Rasterising…
                      </div>
                    )
                  ) : null}

                  {element.type === "box" ? (
                    <div
                      style={{
                        width: Math.max(1, Math.round(element.width * zoom)),
                        height: Math.max(1, Math.round(element.height * zoom)),
                        borderWidth: Math.max(1, element.thickness * zoom),
                        ...(element.rounding > 0 ? { borderRadius: element.rounding * 2 * zoom } : {}),
                      }}
                      className="border-black"
                    />
                  ) : null}

                  {element.type === "line" ? (
                    <div
                      style={{
                        width: Math.max(1, (element.vertical ? element.thickness : element.length) * zoom),
                        height: Math.max(1, (element.vertical ? element.length : element.thickness) * zoom),
                      }}
                      className="bg-black"
                    />
                  ) : null}
                </div>

                {primary?.id === element.id && !editing ? (
                  <div
                    className="absolute left-0 z-20 flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5 text-foreground shadow-md"
                    style={{
                      top: element.y * zoom < 44 ? "calc(100% + 8px)" : "auto",
                      bottom: element.y * zoom < 44 ? "auto" : "calc(100% + 8px)",
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      aria-label="Duplicate element"
                      title="Duplicate (Ctrl+D)"
                      onClick={onDuplicate}
                      className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Copy className="size-3" />
                    </button>
                    {"rotation" in element ? (
                      <button
                        type="button"
                        aria-label="Rotate element 90 degrees"
                        title={`Rotate 90° (now ${rotation})`}
                        onClick={onRotate}
                        className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <RotateCw className="size-3" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label="Bring forward"
                      title="Bring forward"
                      onClick={() => onArrange("up")}
                      className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <ArrowUp className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Send backward"
                      title="Send backward"
                      onClick={() => onArrange("down")}
                      className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <ArrowDown className="size-3" />
                    </button>
                    <span className="mx-0.5 h-3.5 w-px bg-border" />
                    <button
                      type="button"
                      aria-label="Delete element"
                      title="Delete (Del)"
                      onClick={onDelete}
                      className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ) : null}

                {primary?.id === element.id && !editing
                  ? handles.map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        aria-label={HANDLE_LABEL[dir]}
                        title={HANDLE_LABEL[dir]}
                        onPointerDown={(event) => beginResize(event, element, dir)}
                        onPointerMove={resizeMove}
                        onPointerUp={endResize}
                        onPointerCancel={endResize}
                        className={cn(
                          "absolute z-20 size-2.5 touch-none rounded-[2px] border border-white bg-blue-600 shadow-sm",
                          HANDLE_POS[dir],
                        )}
                      />
                    ))
                  : null}
              </div>
            );
          })}

          {guides.map((guide) => (
            <div
              key={`${guide.axis}-${guide.at}`}
              className={cn("pointer-events-none absolute z-30 bg-blue-500", guide.axis === "x" ? "inset-y-0 w-px" : "inset-x-0 h-px")}
              style={guide.axis === "x" ? { left: Math.round(guide.at * zoom) } : { top: Math.round(guide.at * zoom) }}
            />
          ))}

          {marquee ? (
            <div
              className="pointer-events-none absolute z-30 border border-blue-600 bg-blue-500/10"
              style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}
            />
          ) : null}
        </div>

        <p className="max-w-[560px] pt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
          Drag to move · drag a handle to resize · double-click text to edit · Shift-click or drag a box to select
          more · hold Alt to place freely
        </p>
      </div>
    </div>
  );
}
