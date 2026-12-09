"use client";

import type { CSSProperties } from "react";

import { renderTemplateText } from "@/lib/label-template";
import type { LabelTemplate, TemplateElement, TemplateRow } from "@/lib/label-template";

/** Colour, type and decoration, without placement. */
export function elementContentStyle(element: TemplateElement): CSSProperties {
  return {
    boxSizing: "border-box",
    color: element.color,
    fontSize: element.kind === "text" ? `${element.fontSize}pt` : undefined,
    fontWeight: element.bold ? 800 : 400,
    fontStyle: element.italic ? "italic" : undefined,
    textTransform: element.uppercase ? "uppercase" : "none",
    textAlign: element.align,
    lineHeight: 1.02,
    background: element.kind === "box" ? element.background : undefined,
    border: element.borderWidth > 0 ? `${element.borderWidth}mm solid ${element.borderColor}` : undefined,
    borderRadius: element.radius ? `${element.radius}mm` : undefined,
  };
}

/** Absolute placement plus content, measured in millimetres. */
export function elementBoxStyle(element: TemplateElement): CSSProperties {
  return {
    ...elementContentStyle(element),
    position: "absolute",
    left: `${element.x}mm`,
    top: `${element.y}mm`,
    width: `${element.w}mm`,
    height: `${element.h}mm`,
    transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
  };
}

export function TemplateElementView({
  element,
  row,
  brand,
  bare = false,
  fill = false,
}: {
  element: TemplateElement;
  row: TemplateRow;
  brand: string;
  /** Draw content only; the parent supplies position and size. */
  bare?: boolean;
  fill?: boolean;
}) {
  const style: CSSProperties = bare ? elementContentStyle(element) : elementBoxStyle(element);
  const size = fill ? { width: "100%", height: "100%" } : {};

  if (element.kind === "logo") {
    return (
      <div style={{ ...style, ...size, border: undefined, display: "grid", placeItems: "center", overflow: "hidden" }}>
        {element.src ? (
          // eslint-disable-next-line @next/next/no-img-element -- the logo is a local data URL
          <img src={element.src} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
        ) : null}
      </div>
    );
  }
  if (element.kind === "box") return <div style={{ ...style, ...size }} />;
  return (
    <div
      style={{
        ...style,
        ...size,
        display: "flex",
        alignItems: "center",
        justifyContent:
          element.align === "center" ? "center" : element.align === "right" ? "flex-end" : "flex-start",
        overflow: "hidden",
        overflowWrap: "anywhere",
        whiteSpace: "pre-wrap",
      }}
    >
      <span>{renderTemplateText(element.text, row, brand)}</span>
    </div>
  );
}

/**
 * Draws a saved template at the width of one A4 label cell.
 * Content scales with the width, so a 6-up design also prints on 9-up cells.
 */
export function TemplateLabel({
  template,
  row,
  brand,
  width,
  height,
}: {
  template: LabelTemplate;
  row: TemplateRow;
  brand: string;
  /** Label cell width in millimetres. */
  width: number;
  /** Label cell height in millimetres. */
  height: number;
}) {
  // Keep the design inside the cell: fit by the tighter of the two sides.
  const scale = Math.min(width / template.width, height / template.height);
  const offsetX = (width - template.width * scale) / 2;
  const offsetY = (height - template.height * scale) / 2;
  return (
    <div className="a4-template" style={{ width: `${width}mm`, height: `${height}mm` }}>
      <div
        className="a4-template__inner"
        style={{
          width: `${template.width}mm`,
          height: `${template.height}mm`,
          transform: `translate(${offsetX}mm, ${offsetY}mm) scale(${scale})`,
        }}
      >
        {template.elements.map((element) => (
          <TemplateElementView key={element.id} element={element} row={row} brand={brand} />
        ))}
      </div>
    </div>
  );
}
