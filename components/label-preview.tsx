"use client";

import { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";

import { barcodeFit } from "@/lib/zpl";
import type { BarcodeElement, BarcodeSymbology, LabelDesign, LabelElement, QrElement, Rotation } from "@/lib/zpl";
import { cn } from "@/lib/utils";

const JS_BARCODE_FORMATS: Partial<Record<BarcodeSymbology, string>> = {
  code128: "CODE128",
  code39: "CODE39",
  ean13: "EAN13",
  upca: "UPC",
  i2of5: "ITF",
};

function rotationStyle(rotation: Rotation): React.CSSProperties {
  if (rotation === "N") return {};
  const degrees = rotation === "R" ? 90 : rotation === "B" ? -90 : 180;
  return { transform: `rotate(${degrees}deg)`, transformOrigin: "top left" };
}

function PreviewBarcode({
  element,
  scale,
  widthDots,
  heightDots,
}: {
  element: BarcodeElement;
  scale: number;
  widthDots: number;
  heightDots: number;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const format = JS_BARCODE_FORMATS[element.symbology];
  // Same module width the printer gets, so the preview matches the label.
  const moduleWidth = barcodeFit(element, widthDots, heightDots).moduleWidth;

  useEffect(() => {
    if (!svgRef.current || !format || !element.data) return;
    try {
      JsBarcode(svgRef.current, element.data, {
        format,
        width: Math.max(1, Math.round(moduleWidth * scale)),
        height: Math.max(8, Math.round(element.height * scale)),
        displayValue: element.humanReadable,
        fontSize: Math.max(6, Math.round(12 * scale)),
        margin: 0,
        background: "#ffffff",
        lineColor: "#000000",
        valid: () => undefined,
      });
    } catch {
      // Invalid payloads stay blank; the designer reports them.
    }
  }, [element.data, element.height, element.humanReadable, moduleWidth, format, scale]);

  if (!format) {
    return (
      <div
        className="grid place-items-center border border-dashed border-black/40 text-[8px] font-medium text-black/60"
        style={{ width: Math.max(24, 60 * scale), height: Math.max(12, element.height * scale) }}
      >
        {element.symbology === "datamatrix" ? "DATA MATRIX" : "PDF417"}
      </div>
    );
  }

  return <svg ref={svgRef} className="block" />;
}

function PreviewQr({ element, scale }: { element: QrElement; scale: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = Math.max(16, Math.round(element.magnification * 25 * scale));

  useEffect(() => {
    if (!canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, element.data || " ", {
      width: size,
      margin: 0,
      errorCorrectionLevel: element.errorCorrection,
    }).catch(() => undefined);
  }, [element.data, element.errorCorrection, size]);

  return <canvas ref={canvasRef} width={size} height={size} className="block" />;
}

function PreviewElement({
  element,
  scale,
  widthDots,
  heightDots,
}: {
  element: LabelElement;
  scale: number;
  widthDots: number;
  heightDots: number;
}) {
  const frame: React.CSSProperties = {
    left: Math.round(element.x * scale),
    top: Math.round(element.y * scale),
    ...rotationStyle("rotation" in element ? element.rotation : "N"),
  };

  switch (element.type) {
    case "text": {
      const block = element.blockWidth > 0;
      return (
        <span
          className="absolute block"
          style={{
            ...frame,
            fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
            fontSize: Math.max(3, element.height * scale),
            lineHeight: 1,
            whiteSpace: block ? "pre-wrap" : "pre",
            wordBreak: block ? "break-word" : undefined,
            width: block ? Math.max(2, element.blockWidth * scale) : undefined,
            textAlign: element.align === "C" ? "center" : element.align === "R" ? "right" : "left",
            background: element.reverse ? "#000" : undefined,
            color: element.reverse ? "#fff" : "#000",
          }}
        >
          {element.text}
        </span>
      );
    }
    case "barcode":
      return (
        <div className="absolute" style={frame}>
          <PreviewBarcode element={element} scale={scale} widthDots={widthDots} heightDots={heightDots} />
        </div>
      );
    case "qr":
      return (
        <div className="absolute" style={frame}>
          <PreviewQr element={element} scale={scale} />
        </div>
      );
    case "box":
      return (
        <div
          className="absolute"
          style={{
            ...frame,
            width: Math.max(1, element.width * scale),
            height: Math.max(1, element.height * scale),
            border: `${Math.max(0.5, element.thickness * scale)}px solid #000`,
            borderRadius: element.rounding > 0 ? element.rounding * 2 * scale : 0,
          }}
        />
      );
    case "line":
      return (
        <div
          className="absolute bg-black"
          style={{
            ...frame,
            width: Math.max(0.5, (element.vertical ? element.thickness : element.length) * scale),
            height: Math.max(0.5, (element.vertical ? element.length : element.thickness) * scale),
          }}
        />
      );
    case "image": {
      const source = element.bitmap?.preview ?? element.src;
      if (!source) return null;
      return (
        <img
          src={source}
          alt=""
          draggable={false}
          className="absolute select-none"
          style={{
            ...frame,
            width: Math.max(1, element.width * scale),
            height: Math.max(1, element.height * scale),
            imageRendering: "pixelated",
          }}
        />
      );
    }
  }
}

/** Static, print-accurate preview of a design (no editing affordances). */
export function LabelPreview({
  design,
  scale = 0.5,
  className,
}: {
  design: LabelDesign;
  scale?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("relative shrink-0 overflow-hidden bg-white text-black", className)}
      style={{
        width: Math.max(8, Math.round(design.widthDots * scale)),
        height: Math.max(8, Math.round(design.heightDots * scale)),
      }}
      aria-hidden
    >
      {design.elements.map((element) => (
        <PreviewElement
          key={element.id}
          element={element}
          scale={scale}
          widthDots={design.widthDots}
          heightDots={design.heightDots}
        />
      ))}
    </div>
  );
}

/** Scale that makes a design fit inside a preview box. */
export function previewScale(design: LabelDesign, maxWidth: number, maxHeight: number) {
  return Math.min(maxWidth / Math.max(1, design.widthDots), maxHeight / Math.max(1, design.heightDots));
}
