import { parseDelimited } from "@/lib/label-batch";

/**
 * Data for the 6-up A4 shelf label sheet.
 *
 * One sheet holds 2 × 3 labels. Every row becomes one label, and the optional
 * quantity repeats that label. The sheet prints on any A4 printer, so no ZPL
 * or label printer is needed.
 */

export type SheetFieldKey = "name" | "plu" | "price" | "origin" | "qty";

export type SheetField = {
  key: SheetFieldKey;
  label: string;
  aliases: string[];
};

export const SHEET_FIELDS: SheetField[] = [
  {
    key: "name",
    label: "Product name",
    aliases: ["productname", "name", "itemname", "description", "itemdescription", "product", "title", "item"],
  },
  {
    key: "plu",
    label: "PLU no.",
    aliases: ["plu", "pluno", "plunumber", "code", "itemcode", "sku", "productcode", "itemno", "itemnumber", "stockcode"],
  },
  {
    key: "price",
    label: "Price",
    aliases: ["price", "sellingprice", "retail", "retailprice", "sellprice", "amount", "unitprice", "mrp"],
  },
  {
    key: "origin",
    label: "Origin",
    aliases: ["origin", "country", "countryoforigin", "madein", "source"],
  },
  {
    key: "qty",
    label: "Qty",
    aliases: ["qty", "quantity", "copies", "count", "labels", "nooflabels"],
  },
];

export type SheetRow = {
  id: string;
  name: string;
  plu: string;
  price: string;
  origin: string;
  qty: number;
};

export type SheetMapping = Record<SheetFieldKey, number>;

export const LABELS_PER_SHEET = 6;
export const MAX_SHEET_ROWS = 400;
export const MAX_SHEET_COPIES = 20;
export const SHEET_WIDTH_MM = 198;
export const SHEET_HEIGHT_MM = 285;
export const SHEET_GAP_MM = 4;

export type SheetLayout = {
  id: string;
  label: string;
  columns: number;
  rows: number;
  count: number;
};

export const SHEET_LAYOUTS: SheetLayout[] = [
  { id: "2x3", label: "2 × 3", columns: 2, rows: 3, count: 6 },
  { id: "2x4", label: "2 × 4", columns: 2, rows: 4, count: 8 },
  { id: "3x3", label: "3 × 3", columns: 3, rows: 3, count: 9 },
  { id: "2x6", label: "2 × 6", columns: 2, rows: 6, count: 12 },
  { id: "3x4", label: "3 × 4", columns: 3, rows: 4, count: 12 },
  { id: "4x3", label: "4 × 3", columns: 4, rows: 3, count: 12 },
  { id: "3x5", label: "3 × 5", columns: 3, rows: 5, count: 15 },
  { id: "4x4", label: "4 × 4", columns: 4, rows: 4, count: 16 },
  { id: "1x3", label: "1 × 3", columns: 1, rows: 3, count: 3 },
];

export type SheetSettings = {
  layout: string;
  showPlu: boolean;
  showPrice: boolean;
  showOrigin: boolean;
  nameSize: "s" | "m" | "l";
  sheetCopies: number;
  logo: string | null;
  logoSize: "s" | "m" | "l";
  showBrand: boolean;
  headerColor: string;
  headerTextColor: string;
  accentColor: string;
  showBorder: boolean;
  font: string;
  headerStyle: "solid" | "light";
  align: "center" | "left";
  uppercaseName: boolean;
  design: "classic" | "market";
  frameColor: string;
  brandColor: string;
  priceColor: string;
  currency: string;
  tagline: string;
};

export const DEFAULT_SHEET_SETTINGS: SheetSettings = {
  layout: "2x3",
  showPlu: true,
  showPrice: true,
  showOrigin: true,
  nameSize: "m",
  sheetCopies: 1,
  logo: null,
  logoSize: "m",
  showBrand: true,
  headerColor: "#111111",
  headerTextColor: "#ffffff",
  accentColor: "#c9a24a",
  showBorder: true,
  font: "sora",
  headerStyle: "solid",
  align: "center",
  uppercaseName: true,
  design: "classic",
  frameColor: "#0b6b3a",
  brandColor: "#d21a1a",
  priceColor: "#d21a1a",
  currency: "AED",
  tagline: "Trusted Market Since 1971",
};

export const LABEL_FONTS: Array<{ id: string; label: string; stack: string }> = [
  // Keep the "sora" id so saved templates keep working; the family is now Google Sans Flex.
  { id: "sora", label: "Google Sans Flex", stack: '"Google Sans Flex", Helvetica, Arial, sans-serif' },
  { id: "mono", label: "JetBrains Mono", stack: '"JetBrains Mono", ui-monospace, monospace' },
  { id: "serif", label: "Serif", stack: 'Georgia, "Times New Roman", serif' },
  { id: "sans", label: "Arial", stack: 'Arial, Helvetica, sans-serif' },
];

export function labelFontStack(id: string) {
  return LABEL_FONTS.find((font) => font.id === id)?.stack ?? LABEL_FONTS[0].stack;
}

export function layoutOf(settings: SheetSettings): SheetLayout {
  return SHEET_LAYOUTS.find((layout) => layout.id === settings.layout) ?? SHEET_LAYOUTS[0];
}

/** Label size for one layout, worked out from the 198 × 285 mm printable A4 area. */
export function sheetGeometry(settings: SheetSettings) {
  const layout = layoutOf(settings);
  const labelWidth = (SHEET_WIDTH_MM - SHEET_GAP_MM * (layout.columns - 1)) / layout.columns;
  const labelHeight = (SHEET_HEIGHT_MM - SHEET_GAP_MM * (layout.rows - 1)) / layout.rows;
  return {
    layout,
    labelWidth: Math.round(labelWidth * 10) / 10,
    labelHeight: Math.round(labelHeight * 10) / 10,
    scale: labelHeight / 92,
  };
}
export const MAX_SHEET_LABELS = 360;

let rowSeq = 0;

export function sheetRow(values: Partial<Omit<SheetRow, "id">> = {}): SheetRow {
  rowSeq += 1;
  return {
    id: `sheet-${Date.now().toString(36)}-${rowSeq}`,
    name: values.name ?? "",
    plu: values.plu ?? "",
    price: values.price ?? "",
    origin: values.origin ?? "",
    qty: clampQty(values.qty ?? 1),
  };
}

function clampQty(value: number) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_SHEET_LABELS, Math.max(1, Math.round(value)));
}

export function sampleSheetRows(): SheetRow[] {
  return [
    sheetRow({ name: "Strawberry", plu: "640", price: "6.00", origin: "" }),
    sheetRow({ name: "Tapioca Kappa", plu: "720", price: "18.50/KG", origin: "" }),
    sheetRow({ name: "Mango Chonsa", plu: "284", price: "12.00/KG", origin: "" }),
    sheetRow({ name: "Green Chilli", plu: "118", price: "9.75/KG", origin: "" }),
    sheetRow({ name: "Red Onion", plu: "407", price: "7.25/KG", origin: "" }),
    sheetRow({ name: "Fresh Coriander", plu: "512", price: "2.50", origin: "" }),
  ];
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True when the first row looks like column names rather than data. */
export function looksLikeSheetHeader(cells: string[]) {
  return cells.some((cell) => {
    const header = normalize(cell);
    if (!header) return false;
    return SHEET_FIELDS.some(
      (field) => field.aliases.includes(header) || field.aliases.some((alias) => header.startsWith(alias)),
    );
  });
}

export function emptyMapping(): SheetMapping {
  return { name: -1, plu: -1, price: -1, origin: -1, qty: -1 };
}

/** Match each field to the best header, first by exact name, then by prefix. */
export function guessSheetMapping(headers: string[]): SheetMapping {
  const normalized = headers.map(normalize);
  const mapping = emptyMapping();
  const used = new Set<number>();

  const scored = SHEET_FIELDS.flatMap((field) =>
    normalized.map((header, index) => {
      if (!header) return { key: field.key, index, score: 0 };
      let score = 0;
      if (field.aliases.includes(header)) score = 3;
      else if (field.aliases.some((alias) => header.startsWith(alias) || header.includes(alias))) score = 2;
      else if (field.aliases.some((alias) => alias.startsWith(header) && header.length > 2)) score = 1;
      return { key: field.key, index, score };
    }),
  ).sort((a, b) => b.score - a.score);

  for (const candidate of scored) {
    if (candidate.score === 0) continue;
    if (mapping[candidate.key] !== -1) continue;
    if (used.has(candidate.index)) continue;
    mapping[candidate.key] = candidate.index;
    used.add(candidate.index);
  }

  return mapping;
}

/** Header-less files fall back to: product name, PLU, price, origin, qty. */
export function positionalMapping(width: number): SheetMapping {
  return {
    name: width > 0 ? 0 : -1,
    plu: width > 1 ? 1 : -1,
    price: width > 2 ? 2 : -1,
    origin: width > 3 ? 3 : -1,
    qty: width > 4 ? 4 : -1,
  };
}

export function sheetRowsFromMatrix(matrix: string[][], hasHeader: boolean, mapping: SheetMapping): SheetRow[] {
  const start = hasHeader ? 1 : 0;
  return matrix
    .slice(start, start + MAX_SHEET_ROWS)
    .map((cells) => {
      const read = (key: SheetFieldKey) => {
        const index = mapping[key];
        return index >= 0 ? (cells[index] ?? "").trim() : "";
      };
      const qty = Number.parseInt(read("qty").replace(/[^0-9]/g, ""), 10);
      return sheetRow({
        name: read("name"),
        plu: read("plu"),
        price: read("price"),
        origin: read("origin"),
        qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      });
    })
    .filter((row) => row.name || row.plu || row.price);
}

export function readDelimited(text: string): string[][] {
  return parseDelimited(text);
}

/** Repeat each row by its quantity, then cut the list at the print limit. */
export function expandSheetRows(rows: SheetRow[]): SheetRow[] {
  const labels: SheetRow[] = [];
  for (const row of rows) {
    const count = clampQty(row.qty);
    for (let copy = 0; copy < count && labels.length < MAX_SHEET_LABELS; copy += 1) labels.push(row);
  }
  return labels;
}

export function sheetCount(labels: number, perPage = LABELS_PER_SHEET) {
  return Math.max(1, Math.ceil(labels / perPage));
}

/** Cut a label list into pages that hold exactly one layout page each. */
export function paginateLabels(labels: SheetRow[], perPage = LABELS_PER_SHEET): SheetRow[][] {
  const pages: SheetRow[][] = [];
  for (let index = 0; index < labels.length; index += perPage) {
    pages.push(labels.slice(index, index + perPage));
  }
  return pages;
}

export function sheetTemplateCsv() {
  return [
    "Product name,PLU no.,Price,Origin,Qty",
    "Strawberry,640,6.00,,1",
    "Tapioca Kappa,720,18.50/KG,India,2",
    "Mango Chonsa,284,12.00/KG,,",
  ].join("\r\n");
}
