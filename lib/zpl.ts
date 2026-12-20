import { DEFAULT_LABEL_SIZE } from "@/lib/label-sizes";

export type Rotation = "N" | "R" | "I" | "B";

export type BarcodeSymbology = "code128" | "code39" | "ean13" | "upca" | "i2of5" | "datamatrix" | "pdf417";

type BaseElement = {
  id: string;
  x: number;
  y: number;
  /** Optional layer name. Falls back to the content or the element type. */
  label?: string;
  /** Hidden layers stay in the design but are left out of the ZPL and the canvas. */
  hidden?: boolean;
};

export type TextFont = "0" | "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";

export type TextElement = BaseElement & {
  type: "text";
  text: string;
  height: number;
  width: number;
  font: TextFont;
  /** ^FB field-block width in dots; 0 disables wrapping. */
  blockWidth: number;
  align: "L" | "C" | "R";
  maxLines: number;
  rotation: Rotation;
  reverse: boolean;
};

export type BarcodeElement = BaseElement & {
  type: "barcode";
  symbology: BarcodeSymbology;
  data: string;
  height: number;
  moduleWidth: number;
  humanReadable: boolean;
  rotation: Rotation;
};

export type QrElement = BaseElement & {
  type: "qr";
  data: string;
  magnification: number;
  errorCorrection: "L" | "M" | "Q" | "H";
  rotation: Rotation;
};

export type BoxElement = BaseElement & {
  type: "box";
  width: number;
  height: number;
  thickness: number;
  rounding: number;
};

export type LineElement = BaseElement & {
  type: "line";
  length: number;
  thickness: number;
  vertical: boolean;
};

/** 1-bit raster for ^GF: one hex string, rows padded to whole bytes, 1 = black dot. */
export type ImageRaster = {
  width: number;
  height: number;
  hex: string;
  preview: string;
};

export type ImageElement = BaseElement & {
  type: "image";
  name: string;
  /** Downscaled source image as a data URL; used to rebuild the raster on resize. */
  src: string;
  width: number;
  height: number;
  threshold: number;
  bitmap: ImageRaster | null;
};

export type LabelElement = TextElement | BarcodeElement | QrElement | BoxElement | LineElement | ImageElement;

export type ElementType = LabelElement["type"];

/** Any editable field of any element type. Use for partial updates and resize patches. */
export type ElementPatch = Partial<Omit<TextElement, "type" | "id">> &
  Partial<Omit<BarcodeElement, "type" | "id">> &
  Partial<Omit<QrElement, "type" | "id">> &
  Partial<Omit<BoxElement, "type" | "id">> &
  Partial<Omit<LineElement, "type" | "id">> &
  Partial<Omit<ImageElement, "type" | "id">>;

export type LabelSettings = {
  dpi: 203 | 300;
  copies: number;
  darkness: number;
  speed: number;
  mediaTracking: "N" | "V" | "W" | "M";
};

export type LabelDesign = {
  sizeId: string;
  widthIn: number;
  heightIn: number;
  widthDots: number;
  heightDots: number;
  settings: LabelSettings;
  elements: LabelElement[];
};

export const BARCODE_SYMBOLOGIES: Array<{ value: BarcodeSymbology; label: string; hint: string }> = [
  { value: "code128", label: "Code 128 (^BC)", hint: "Variable length, alphanumeric" },
  { value: "code39", label: "Code 39 (^B3)", hint: "Uppercase, digits and - . $ / + %" },
  { value: "ean13", label: "EAN-13 (^BE)", hint: "12 digits, check digit added" },
  { value: "upca", label: "UPC-A (^BU)", hint: "11 digits, check digit added" },
  { value: "i2of5", label: "Interleaved 2 of 5 (^B2)", hint: "Even number of digits" },
  { value: "datamatrix", label: "Data Matrix (^BX)", hint: "2D, high density" },
  { value: "pdf417", label: "PDF417 (^B7)", hint: "2D, stacked, large payloads" },
];

export const TEXT_FONTS: Array<{ value: TextFont; label: string; detail: string }> = [
  { value: "0", label: "Scalable (^A0)", detail: "Any dot size, sharp at 203 and 300 dpi" },
  { value: "A", label: "Bitmap A", detail: "9 × 5 dots per character" },
  { value: "B", label: "Bitmap B", detail: "11 × 7 dots per character" },
  { value: "C", label: "Bitmap C", detail: "18 × 10 dots per character" },
  { value: "D", label: "Bitmap D", detail: "18 × 10 dots per character" },
  { value: "E", label: "Bitmap E", detail: "28 × 15 dots per character" },
  { value: "F", label: "Bitmap F", detail: "26 × 13 dots per character" },
  { value: "G", label: "Bitmap G", detail: "60 × 40 dots per character" },
  { value: "H", label: "Bitmap H", detail: "21 × 13 dots per character" },
];

export const LAYER_NAMES: Record<ElementType, string> = {
  text: "Text",
  barcode: "Barcode",
  qr: "QR code",
  box: "Box",
  line: "Line",
  image: "Image",
};

let elementSeq = 0;

export function elementId(prefix: string) {
  elementSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${elementSeq}`;
}

export function createElement(type: ElementType, x: number, y: number): LabelElement {
  const base = { id: elementId(type), x, y };
  switch (type) {
    case "text":
      return {
        ...base,
        type,
        text: "NEW TEXT",
        height: 30,
        width: 0,
        font: "0",
        blockWidth: 0,
        align: "L",
        maxLines: 3,
        rotation: "N",
        reverse: false,
      };
    case "barcode":
      return {
        ...base,
        type,
        symbology: "code128",
        data: "0123456789012",
        height: 90,
        moduleWidth: 3,
        humanReadable: true,
        rotation: "N",
      };
    case "qr":
      return { ...base, type, data: "https://example.com", magnification: 4, errorCorrection: "Q", rotation: "N" };
    case "box":
      return { ...base, type, width: 240, height: 120, thickness: 2, rounding: 0 };
    case "line":
      return { ...base, type, length: 240, thickness: 2, vertical: false };
    case "image":
      throw new Error("Image elements are created from an uploaded file");
  }
}

type Dims = { width: number; height: number };

function bounded(value: number, max: number, min = 1) {
  return Math.min(Math.max(min, Math.round(value)), Math.max(min, Math.round(max)));
}

/**
 * Rescale a layout when the label size or dpi changes, so the elements keep their
 * relative positions and proportions instead of spilling outside the new label.
 */
export function fitElements(elements: LabelElement[], from: Dims, to: Dims): LabelElement[] {
  if (from.width <= 0 || from.height <= 0) return elements;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  const s = Math.min(sx, sy);

  return elements.map((element) => {
    const x = bounded(element.x * sx, to.width - 1, 0);
    const y = bounded(element.y * sy, to.height - 1, 0);

    switch (element.type) {
      case "text":
        return {
          ...element,
          x,
          y,
          height: bounded(element.height * sy, to.height, 6),
          width: element.width > 0 ? bounded(element.width * sx, to.width, 1) : 0,
          blockWidth: element.blockWidth > 0 ? bounded(element.blockWidth * sx, to.width - x, 8) : 0,
        };
      case "barcode":
        return {
          ...element,
          x,
          y,
          height: bounded(element.height * sy, to.height, 20),
          moduleWidth: bounded(element.moduleWidth * sx, 10, 1),
        };
      case "qr":
        return { ...element, x, y, magnification: bounded(element.magnification * s, 100, 1) };
      case "box":
        return {
          ...element,
          x,
          y,
          width: bounded(element.width * sx, to.width - x, 2),
          height: bounded(element.height * sy, to.height - y, 2),
          thickness: bounded(element.thickness * s, 20, 1),
        };
      case "line":
        return {
          ...element,
          x,
          y,
          length: bounded(element.length * (element.vertical ? sy : sx), to.width, 2),
          thickness: bounded(element.thickness * s, 20, 1),
        };
      case "image":
        // Scale both axes equally so logos keep their aspect ratio; the stored raster is
        // stale until the designer re-rasterises it at the new dot size.
        return {
          ...element,
          x,
          y,
          width: bounded(element.width * s, to.width - x, 8),
          height: bounded(element.height * s, to.height - y, 8),
        };
    }
  });
}

export function defaultElements(): LabelElement[] {
  return [
    { id: "border", type: "box", x: 16, y: 16, width: 780, height: 1186, thickness: 2, rounding: 0 },
    { id: "title", type: "text", x: 48, y: 56, text: "PRODUCT LABEL", height: 40, width: 0, font: "0", blockWidth: 0, align: "L", maxLines: 3, rotation: "N", reverse: false },
    {
      id: "barcode",
      type: "barcode",
      x: 48,
      y: 150,
      symbology: "code128",
      data: "0123456789012",
      height: 130,
      moduleWidth: 3,
      humanReadable: true,
      rotation: "N",
    },
    { id: "sku", type: "text", x: 48, y: 340, text: "SKU 00012345", height: 28, width: 0, font: "0", blockWidth: 0, align: "L", maxLines: 3, rotation: "N", reverse: false },
    { id: "price", type: "text", x: 500, y: 56, text: "$19.99", height: 46, width: 0, font: "0", blockWidth: 0, align: "L", maxLines: 3, rotation: "N", reverse: false },
    { id: "qr", type: "qr", x: 600, y: 200, data: "https://example.com/p/00012345", magnification: 5, errorCorrection: "Q", rotation: "N" },
  ];
}

export function defaultDesign(): LabelDesign {
  return {
    sizeId: DEFAULT_LABEL_SIZE.id,
    widthIn: DEFAULT_LABEL_SIZE.widthIn,
    heightIn: DEFAULT_LABEL_SIZE.heightIn,
    widthDots: Math.round(DEFAULT_LABEL_SIZE.widthIn * 203),
    heightDots: Math.round(DEFAULT_LABEL_SIZE.heightIn * 203),
    settings: { dpi: 203, copies: 1, darkness: 15, speed: 4, mediaTracking: "N" },
    elements: defaultElements(),
  };
}

/** Field data can contain ^ and ~, which ZPL reserves. ^FH switches to hex escapes for those. */
function fieldData(value: string) {
  const cleaned = value.replace(/[\r\n]+/g, " ");
  if (!/[\\^~_]/.test(cleaned)) return `^FD${cleaned}^FS`;
  const escaped = cleaned.replace(/_/g, "_5F").replace(/\^/g, "_5E").replace(/~/g, "_7E");
  return `^FH_^FD${escaped}^FS`;
}

/** Quiet zones the scanner needs, in modules at module width 1. */
const QUIET_MODULES = 20;

/**
 * Modules one symbol needs at module width 1, or null for 2D codes.
 * The count follows the symbology rules: optional quiet zones included.
 */
export function barcodeModules(symbology: BarcodeSymbology, data: string): number | null {
  const clean = data.trim();
  switch (symbology) {
    case "ean13":
    case "upca":
      return 95 + QUIET_MODULES;
    case "code39":
      // Nine elements per character plus the start and stop characters.
      return (Math.max(1, clean.length) + 2) * 16 + QUIET_MODULES;
    case "i2of5": {
      // Start (4), one 18-module block per digit pair, stop (5).
      const digits = Math.max(2, clean.replace(/\D/g, "").length);
      return 9 + 9 * digits + QUIET_MODULES;
    }
    case "code128":
    default:
      // Start, data, check (11 each) and stop (13).
      return 11 * (Math.max(1, clean.length) + 2) + 13 + QUIET_MODULES;
  }
}

export type BarcodeFit = {
  /** Module width the printer gets, 1–10. */
  moduleWidth: number;
  /** Modules in the symbol at module width 1, or null for 2D codes. */
  modules: number | null;
  /** Dots the symbol takes at the chosen module width. */
  dots: number;
  /** Dots the label leaves between the origin and the edge. */
  limit: number;
  /** False when even a 1-dot module is too wide for the space. */
  fits: boolean;
};

/**
 * Space a barcode may use. Bars run along the label width, or along the label
 * height when the element is turned by 90 degrees.
 */
export function barcodeLimit(element: BarcodeElement, widthDots: number, heightDots: number) {
  const turned = element.rotation === "R" || element.rotation === "B";
  const run = turned ? heightDots : widthDots;
  const origin = turned ? element.y : element.x;
  return Math.max(0, Math.round(run - origin) - 4);
}

/**
 * Pick the largest module width that keeps the symbol inside the space left on
 * the label, so a long barcode shrinks instead of printing off the label.
 */
export function barcodeFit(element: BarcodeElement, widthDots: number, heightDots: number): BarcodeFit {
  const modules = barcodeModules(element.symbology, element.data);
  const limit = barcodeLimit(element, widthDots, heightDots);
  const wanted = Math.max(1, Math.round(element.moduleWidth) || 1);
  if (modules === null) return { moduleWidth: wanted, modules, dots: 0, limit, fits: true };
  const room = Math.floor(limit / modules);
  const moduleWidth = Math.max(1, Math.min(wanted, room || 1, 10));
  return { moduleWidth, modules, dots: modules * moduleWidth, limit, fits: modules * moduleWidth <= limit };
}

function barcodeCommand(element: BarcodeElement, moduleWidth: number) {
  const { rotation, height, humanReadable } = element;
  const hr = humanReadable ? "Y" : "N";
  const by = `^BY${moduleWidth},3,${height}`;
  switch (element.symbology) {
    case "code128":
      return `${by}^BC${rotation},${height},${hr},N,N`;
    case "code39":
      return `${by}^B3${rotation},N,${height},${hr},N`;
    case "ean13":
      return `${by}^BE${rotation},${height},${hr},N`;
    case "upca":
      return `${by}^BU${rotation},${height},${hr},N,Y`;
    case "i2of5":
      return `${by}^B2${rotation},${height},${hr},N,N`;
    case "datamatrix":
      return `${by}^BX${rotation},4,200`;
    case "pdf417":
      return `${by}^B7${rotation},${height},2,2`;
  }
}

function elementZpl(element: LabelElement, index: number, dims: Dims) {
  const origin = `^FO${Math.round(element.x)},${Math.round(element.y)}`;
  switch (element.type) {
    case "text": {
      const width = element.width > 0 ? element.width : element.height;
      const reverse = element.reverse ? "^FR" : "";
      const block =
        element.blockWidth > 0
          ? `^FB${Math.round(element.blockWidth)},${Math.max(1, Math.round(element.maxLines))},0,${element.align},0`
          : "";
      return `${origin}^FX ${index + 1} text^FS${origin}${block}^A${element.font}${element.rotation},${element.height},${width}${reverse}${fieldData(element.text)}`;
    }
    case "barcode":
      return `${origin}^FX ${index + 1} barcode^FS${origin}${barcodeCommand(element, barcodeFit(element, dims.width, dims.height).moduleWidth)}${fieldData(element.data)}`;
    case "qr":
      return `${origin}^FX ${index + 1} qr^FS${origin}^BQ${element.rotation},2,${element.magnification},${element.errorCorrection}${fieldData(`${element.errorCorrection}A,${element.data}`)}`;
    case "box":
      return `${origin}^FX ${index + 1} box^FS${origin}^GB${element.width},${element.height},${element.thickness},B,${element.rounding}^FS`;
    case "line":
      return `${origin}^FX ${index + 1} line^FS${origin}^GB${element.vertical ? element.thickness : element.length},${element.vertical ? element.length : element.thickness},${element.thickness},B,0^FS`;
    case "image": {
      if (!element.bitmap) return `${origin}^FX ${index + 1} image (no raster)^FS`;
      const { width, height, hex } = element.bitmap;
      const bytesPerRow = Math.ceil(width / 8);
      const total = bytesPerRow * height;
      // Keep each data line short so long bitmaps do not trip the printer's line buffer.
      const data = hex.replace(/(.{200})/g, "$1\n");
      return `${origin}^FX ${index + 1} image^FS${origin}^GFA,${total},${total},${bytesPerRow},${data}^FS`;
    }
  }
}

export function buildZpl(design: LabelDesign): string {
  const { widthDots, heightDots, settings, elements } = design;
  const lines = [
    "^XA",
    "^FX Generated by STK-ADJ label designer",
    `^PW${Math.round(widthDots)}`,
    `^LL${Math.round(heightDots)}`,
    "^LH0,0",
    "^CI28",
    `^MD${settings.darkness}`,
    `^PR${settings.speed}`,
    `^MN${settings.mediaTracking}`,
    `^PQ${settings.copies},0,1,N`,
  ];
  const dims = { width: widthDots, height: heightDots };
  const printed = elements.filter((element) => !element.hidden);
  for (const [index, element] of printed.entries()) lines.push(elementZpl(element, index, dims));
  lines.push("^XZ");
  return lines.join("\n");
}

export function downloadPrn(design: LabelDesign) {
  const zpl = buildZpl(design);
  const blob = new Blob([zpl], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `label-${design.sizeId}-${design.widthDots}x${design.heightDots}.prn`;
  anchor.click();
  URL.revokeObjectURL(url);
}
