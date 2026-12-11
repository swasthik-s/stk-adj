"use client";

import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { Copy, Trash2 } from "lucide-react";
import QRCode from "qrcode";

import { barcodeFit } from "@/lib/zpl";
import type { BarcodeElement, BarcodeSymbology, ElementType, LabelElement, Rotation } from "@/lib/zpl";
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

function rotationStyle(rotation: Rotation): React.CSSProperties {
  if (rotation === "N") return {};
  const degrees = rotation === "R" ? 90 : rotation === "B" ? -90 : 180;
  return { transform: `rotate(${degrees}deg)`, transformOrigin: "top left" };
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
  const moduleWidth = barcodeFit(element, widthDots, heightDots).moduleWidth;

  useEffect(() => {
    if (!svgRef.current || !format || !valid) return;
    try {
      JsBarcode(svgRef.current, element.data, {
        format,
        width: Math.max(1, Math.round(moduleWidth * zoom)),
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
  }, [element.data, element.height, element.humanReadable, moduleWidth, format, valid, zoom]);

  if (!format) {
    return (
      <div
        className="flex items-center justify-center border border-black/60 bg-[repeating-linear-gradient(45deg,#000_0_2px,#fff_2px_5px)] text-[9px] font-medium tracking-wide text-black"
        style={{ width: 120 * zoom, height: Math.max(24, element.height * zoom) }}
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

function canResize(element: LabelElement) {
  return element.type === "box" || element.type === "line";
}

export function LabelCanvas({
  widthDots,
  heightDots,
  elements,
  selectedId,
  zoom,
  onSelect,
  onMove,
  onResize,
  onDrop,
  onDropFiles,
  onDuplicate,
  onDelete,
}: {
  widthDots: number;
  heightDots: number;
  elements: LabelElement[];
  selectedId: string | null;
  zoom: number;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void;
  onResize: (id: string, patch: Partial<LabelElement>) => void;
  onDrop: (type: ElementType, x: number, y: number) => void;
  onDropFiles: (files: File[], x: number, y: number) => void;
  onDuplicate: (element: LabelElement) => void;
  onDelete: (id: string) => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const resizeRef = useRef<{ id: string; startX: number; startY: number; element: LabelElement } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  function beginDrag(event: React.PointerEvent<HTMLDivElement>, element: LabelElement) {
    event.stopPropagation();
    event.preventDefault();
    onSelect(element.id);
    dragRef.current = { id: element.id, startX: event.clientX, startY: event.clientY, originX: element.x, originY: element.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event: React.PointerEvent<HTMLDivElement>) {
    const current = dragRef.current;
    if (!current) return;
    // Snap to 2 dots and keep the element's origin on the label.
    const snap = (value: number, max: number) =>
      Math.min(Math.max(0, Math.round(value / 2) * 2), Math.max(0, Math.round(max)));
    onMove(
      current.id,
      snap(current.originX + (event.clientX - current.startX) / zoom, widthDots - 8),
      snap(current.originY + (event.clientY - current.startY) / zoom, heightDots - 8),
    );
  }

  function beginResize(event: React.PointerEvent<HTMLDivElement>, element: LabelElement) {
    event.stopPropagation();
    event.preventDefault();
    onSelect(element.id);
    resizeRef.current = { id: element.id, startX: event.clientX, startY: event.clientY, element };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function resize(event: React.PointerEvent<HTMLDivElement>) {
    const current = resizeRef.current;
    if (!current) return;
    const dx = (event.clientX - current.startX) / zoom;
    const dy = (event.clientY - current.startY) / zoom;
    const snap = (value: number) => Math.max(2, Math.round(value / 2) * 2);
    const element = current.element;
    if (element.type === "box") {
      onResize(current.id, { width: snap(element.width + dx), height: snap(element.height + dy) });
    } else if (element.type === "line") {
      onResize(current.id, { length: snap(element.length + (element.vertical ? dy : dx)) });
    }
  }

  function drop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const sheet = sheetRef.current;
    if (!sheet) return;
    const rect = sheet.getBoundingClientRect();
    const snap = (value: number, max: number) =>
      Math.min(Math.max(0, Math.round(value / 2) * 2), Math.max(0, Math.round(max)));
    const x = snap((event.clientX - rect.left) / zoom, widthDots - 8);
    const y = snap((event.clientY - rect.top) / zoom, heightDots - 8);

    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      onDropFiles(files, x, y);
      return;
    }

    const type = event.dataTransfer.getData(LABEL_DRAG_MIME) as ElementType;
    if (!type) return;
    onDrop(type, x, y);
  }

  return (
    <div
      className="relative h-full overflow-auto bg-muted/50 p-8"
      onPointerDown={() => onSelect(null)}
      role="presentation"
    >
      <div
        ref={sheetRef}
        className={cn(
          "relative mx-auto bg-white text-black shadow-sm ring-1 ring-black/10 transition-shadow",
          dragOver && "ring-2 ring-foreground/60",
        )}
        style={{
          width: Math.round(widthDots * zoom),
          height: Math.round(heightDots * zoom),
          backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.13) 1px, transparent 1px)",
          backgroundSize: `${Math.max(6, Math.round(16 * zoom))}px ${Math.max(6, Math.round(16 * zoom))}px`,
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
          const selected = element.id === selectedId;
          // Content is clipped to the label edge, exactly as the printer crops it.
          const clip = {
            maxWidth: Math.max(8, Math.round((widthDots - element.x) * zoom)),
            maxHeight: Math.max(8, Math.round((heightDots - element.y) * zoom)),
          };
          return (
            <div
              key={element.id}
              onPointerDown={(event) => beginDrag(event, element)}
              onPointerMove={drag}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              onPointerCancel={() => {
                dragRef.current = null;
              }}
              className={cn(
                "absolute cursor-move touch-none select-none",
                selected && "z-10 outline outline-2 outline-offset-2 outline-foreground",
              )}
              style={{
                left: Math.round(element.x * zoom),
                top: Math.round(element.y * zoom),
                ...rotationStyle("rotation" in element ? element.rotation : "N"),
              }}
            >
              <div className="overflow-hidden" style={clip}>
                {element.type === "text" ? (
                  <span
                    className={cn("block font-mono leading-none", element.reverse && "bg-black text-white")}
                    style={{
                      fontSize: Math.max(8, element.height * zoom),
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
                    width: Math.max(1, element.width * zoom),
                    height: Math.max(1, element.height * zoom),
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

              {selected ? (
                <div
                  className={cn(
                    "absolute left-0 z-20 flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5 text-foreground shadow-sm",
                    element.y * zoom < 48 ? "top-full mt-2" : "-top-9",
                  )}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label="Duplicate element"
                    title="Duplicate element"
                    onClick={() => onDuplicate(element)}
                    className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Copy className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete element"
                    title="Delete element"
                    onClick={() => onDelete(element.id)}
                    className="grid size-6 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              ) : null}

              {selected && canResize(element) ? (
                <div
                  role="presentation"
                  aria-label="Resize element"
                  onPointerDown={(event) => beginResize(event, element)}
                  onPointerMove={resize}
                  onPointerUp={() => {
                    resizeRef.current = null;
                  }}
                  onPointerCancel={() => {
                    resizeRef.current = null;
                  }}
                  className="absolute -right-1.5 -bottom-1.5 z-20 size-3 cursor-nwse-resize touch-none rounded-[2px] border border-background bg-foreground"
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <p className="pt-4 text-center text-[11px] text-muted-foreground">
        Drag elements to move · drag from the palette to place · drop an image file anywhere on the label · corner
        handle resizes boxes and lines
      </p>
    </div>
  );
}
