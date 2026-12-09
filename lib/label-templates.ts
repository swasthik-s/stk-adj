import { getLabelSize } from "@/lib/label-sizes";
import type { LabelDesign, LabelElement, TextElement } from "@/lib/zpl";

const STORAGE_KEY = "stk-adj:label-print-templates:v1";

export type LabelTemplate = {
  id: string;
  name: string;
  design: LabelDesign;
  builtin: boolean;
  updatedAt: number;
};

let templateSeq = 0;

export function templateId() {
  templateSeq += 1;
  return `tpl-${Date.now().toString(36)}-${templateSeq}`;
}

function text(
  id: string,
  x: number,
  y: number,
  value: string,
  height: number,
  extra: Partial<TextElement> = {},
): TextElement {
  return {
    id,
    type: "text",
    x,
    y,
    text: value,
    height,
    width: 0,
    font: "0",
    blockWidth: 0,
    align: "L",
    maxLines: 3,
    rotation: "N",
    reverse: false,
    ...extra,
  };
}

function design(
  sizeId: string,
  widthIn: number,
  heightIn: number,
  elements: LabelElement[],
  settings?: Partial<LabelDesign["settings"]>,
): LabelDesign {
  const dpi = settings?.dpi ?? 203;
  return {
    sizeId,
    widthIn,
    heightIn,
    widthDots: Math.round(widthIn * dpi),
    heightDots: Math.round(heightIn * dpi),
    settings: { dpi, copies: 1, darkness: 15, speed: 4, mediaTracking: "V", ...settings },
    elements,
  };
}

/** 2.25 × 1.25 in shelf tag: item name, price, barcode and SKU. */
function priceTagDesign(): LabelDesign {
  const size = getLabelSize("2.25x1.25");
  return design(size.id, size.widthIn, size.heightIn, [
    { id: "pt-border", type: "box", x: 6, y: 6, width: 445, height: 242, thickness: 2, rounding: 0 },
    text("pt-name", 16, 14, "{{itemName}}", 26, { blockWidth: 424, maxLines: 2 }),
    text("pt-price", 16, 56, "{{price}}", 68),
    {
      id: "pt-barcode",
      type: "barcode",
      x: 16,
      y: 136,
      symbology: "code128",
      data: "{{barcode}}",
      height: 64,
      moduleWidth: 2,
      humanReadable: false,
      rotation: "N",
    },
    text("pt-sku", 16, 208, "SKU {{sku}}", 20, { font: "A" }),
  ]);
}

/** 4 × 2 in product label: name, price, code 128 plus a QR fallback. */
function productLabelDesign(): LabelDesign {
  const size = getLabelSize("4x2");
  return design(size.id, size.widthIn, size.heightIn, [
    { id: "pl-border", type: "box", x: 8, y: 8, width: 796, height: 390, thickness: 2, rounding: 0 },
    text("pl-name", 24, 22, "{{itemName}}", 34, { blockWidth: 560, maxLines: 2 }),
    text("pl-price", 610, 24, "{{price}}", 48, { align: "R" }),
    {
      id: "pl-barcode",
      type: "barcode",
      x: 24,
      y: 150,
      symbology: "code128",
      data: "{{barcode}}",
      height: 110,
      moduleWidth: 2,
      humanReadable: true,
      rotation: "N",
    },
    text("pl-sku", 24, 308, "SKU {{sku}}", 26),
    text("pl-brand", 560, 308, "STK-ADJ", 22, { font: "B", align: "R" }),
  ]);
}

/** Wide 4 × 1.5 in shelf strip: name and price on the left, barcode on the right. */
function shelfStripDesign(): LabelDesign {
  const size = getLabelSize("4x1.5");
  return design(size.id, size.widthIn, size.heightIn, [
    text("ss-name", 20, 18, "{{itemName}}", 32, { blockWidth: 420, maxLines: 2 }),
    text("ss-price", 20, 90, "{{price}}", 56),
    text("ss-sku", 20, 230, "SKU {{sku}}", 22, { font: "A" }),
    {
      id: "ss-barcode",
      type: "barcode",
      x: 468,
      y: 40,
      symbology: "code128",
      data: "{{barcode}}",
      height: 80,
      moduleWidth: 2,
      humanReadable: true,
      rotation: "N",
    },
  ]);
}

const BUILTIN_CACHE: LabelTemplate[] = [
  { id: "builtin-price-tag", name: "Shelf price tag · 2.25 × 1.25 in", design: priceTagDesign(), builtin: true, updatedAt: 0 },
  { id: "builtin-product", name: "Product label · 4 × 2 in", design: productLabelDesign(), builtin: true, updatedAt: 0 },
  { id: "builtin-shelf-strip", name: "Shelf strip · 4 × 1.5 in", design: shelfStripDesign(), builtin: true, updatedAt: 0 },
];

export function builtinTemplates(): LabelTemplate[] {
  return BUILTIN_CACHE;
}

function isDesign(value: unknown): value is LabelDesign {
  if (!value || typeof value !== "object") return false;
  const candidate = value as LabelDesign;
  return (
    typeof candidate.widthDots === "number" &&
    typeof candidate.heightDots === "number" &&
    typeof candidate.widthIn === "number" &&
    typeof candidate.heightIn === "number" &&
    Array.isArray(candidate.elements) &&
    !!candidate.settings
  );
}

/** Normalise text elements saved before fonts and field blocks existed. */
export function normalizeDesign(design: LabelDesign): LabelDesign {
  return {
    ...design,
    elements: design.elements.map((element) =>
      element.type === "text"
        ? {
            ...element,
            font: element.font ?? "0",
            blockWidth: element.blockWidth ?? 0,
            align: element.align ?? "L",
            maxLines: element.maxLines ?? 3,
          }
        : element,
    ),
  };
}

export function loadLabelTemplates(): LabelTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LabelTemplate[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((template) => template && typeof template.id === "string" && isDesign(template.design))
      .map((template) => ({
        ...template,
        builtin: false,
        design: normalizeDesign(template.design),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function persist(templates: LabelTemplate[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
}

/** Save a design as a reusable print template. Images are kept as sources only. */
export function saveLabelTemplate(name: string, source: LabelDesign): LabelTemplate {
  const design: LabelDesign = {
    ...source,
    elements: source.elements.map((element) => (element.type === "image" ? { ...element, bitmap: null } : element)),
  };
  const template: LabelTemplate = {
    id: templateId(),
    name: name.trim() || "Untitled template",
    design,
    builtin: false,
    updatedAt: Date.now(),
  };
  const next = [template, ...loadLabelTemplates()].slice(0, 40);
  persist(next);
  return template;
}

export function deleteLabelTemplate(id: string) {
  persist(loadLabelTemplates().filter((template) => template.id !== id));
}

export function defaultTemplate(): LabelTemplate {
  return BUILTIN_CACHE[0];
}

export const DEFAULT_TEMPLATE_ID = BUILTIN_CACHE[0].id;
