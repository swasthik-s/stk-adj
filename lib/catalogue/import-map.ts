import type { Item } from "@/lib/catalogue/types";

export type FieldKey =
  | "barcode"
  | "name"
  | "itemNumber"
  | "category"
  | "brand"
  | "cost"
  | "wac"
  | "price"
  | "stock"
  | "outerStock"
  | "conversionFactor"
  | "packSize"
  | "moq"
  | "openPoQty"
  | "supplierName"
  | "sales7d"
  | "sales30d"
  | "sales90d"
  | "dailySales"
  | "expiryDays"
  | "isKvi"
  | "taxRate";

export type Mapping = Partial<Record<FieldKey, string>>;

export const FIELD_LABELS: Record<FieldKey, string> = {
  barcode: "Barcode",
  name: "Item name",
  itemNumber: "Item number",
  category: "Category",
  brand: "Brand",
  cost: "Unit cost",
  wac: "WAC / average cost",
  price: "Selling price",
  stock: "PCS stock",
  outerStock: "Outer stock",
  conversionFactor: "PCS per outer",
  packSize: "Pack size",
  moq: "MOQ",
  openPoQty: "Open PO quantity",
  supplierName: "Supplier",
  sales7d: "Sales 7 days",
  sales30d: "Sales 30 days",
  sales90d: "Sales 90 days",
  dailySales: "Daily sales",
  expiryDays: "Days to expiry",
  isKvi: "KVI flag",
  taxRate: "Tax rate",
};

const ALIASES: Record<FieldKey, string[]> = {
  barcode: ["barcode", "item barcode", "barcode no", "barcode number", "ean", "upc", "gtin"],
  name: ["item name", "product name", "description", "item description", "name", "particulars", "item"],
  itemNumber: ["item number", "item no", "itemno", "sku", "item code", "code", "itrade item", "item id"],
  category: ["category", "department", "dept", "group", "item group", "family", "section", "class"],
  brand: ["brand", "make", "manufacturer", "supplier brand"],
  cost: ["cost", "unit cost", "purchase cost", "latest cost", "landed cost", "buy price", "buying price", "cost price"],
  wac: ["wac", "average cost", "avg cost", "weighted average cost", "moving average cost"],
  price: ["price", "selling price", "unit price", "retail price", "shelf price", "sp", "mrp", "sale price"],
  stock: ["stock", "on hand", "qty", "quantity", "available", "balance", "pcs", "pcs stock", "stock qty", "current stock"],
  outerStock: ["outer stock", "outer qty", "outers", "cartons", "ctn", "box stock", "full cartons"],
  conversionFactor: ["conversion", "conversion factor", "pcs per outer", "units per carton", "outer conversion", "pieces per box"],
  packSize: ["pack size", "pack", "purchase pack", "order pack", "case size", "pack qty"],
  moq: ["moq", "minimum order", "min order qty", "min qty", "minimum order qty"],
  openPoQty: ["open po", "open po qty", "on order", "incoming", "pending po", "po qty"],
  supplierName: ["supplier", "vendor", "supplier name", "vendor name"],
  sales7d: ["sales 7d", "7 day sales", "sales week", "week sales", "sales last 7", "7d sales"],
  sales30d: ["sales 30d", "30 day sales", "sales month", "month sales", "sales mtd", "30d sales"],
  sales90d: ["sales 90d", "90 day sales", "sales quarter", "90d sales"],
  dailySales: ["daily sales", "avg daily sales", "average daily sales", "ads", "average sales", "velocity"],
  expiryDays: ["expiry days", "days to expiry", "shelf life", "expiry", "remaining shelf life"],
  isKvi: ["kvi", "key value", "key value item", "kvi flag", "known value item"],
  taxRate: ["vat", "tax", "vat %", "tax rate", "vat rate"],
};

export const FIELD_ORDER: FieldKey[] = [
  "barcode",
  "name",
  "itemNumber",
  "category",
  "brand",
  "cost",
  "wac",
  "price",
  "stock",
  "outerStock",
  "conversionFactor",
  "packSize",
  "moq",
  "openPoQty",
  "supplierName",
  "sales7d",
  "sales30d",
  "sales90d",
  "dailySales",
  "expiryDays",
  "isKvi",
  "taxRate",
];

export const REQUIRED_FIELDS: FieldKey[] = ["barcode", "name"];

export function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Best column for every field. One header is not reused by two fields. */
export function detectMapping(headers: string[]): Mapping {
  const mapping: Mapping = {};
  const used = new Set<string>();

  for (const field of FIELD_ORDER) {
    const aliases = ALIASES[field];
    let best: { header: string; score: number } | null = null;
    for (const header of headers) {
      if (used.has(header)) continue;
      const value = normalizeHeader(header);
      if (!value) continue;
      for (const alias of aliases) {
        let score = 0;
        if (value === alias) score = 3;
        else if (value.startsWith(alias + " ") || value.endsWith(" " + alias)) score = 2;
        else if (value.includes(alias)) score = 1;
        if (score > (best?.score ?? 0)) best = { header, score };
      }
    }
    if (best) {
      mapping[field] = best.header;
      used.add(best.header);
    }
  }
  return mapping;
}

const KNOWN_COMPETITORS = [
  "nesto",
  "viva",
  "lulu",
  "carrefour",
  "union coop",
  "unioncoop",
  "spar",
  "west zone",
  "westzone",
  "choithram",
  "grandiose",
  "almaya",
  "al maya",
  "safest way",
];

export type CompetitorColumn = { header: string; competitor: string };

/** Competitor price columns, e.g. "competitor: Nesto" or "Nesto price". */
export function detectCompetitors(headers: string[]): CompetitorColumn[] {
  const result: CompetitorColumn[] = [];
  for (const header of headers) {
    const value = normalizeHeader(header);
    if (!value) continue;
    let name = "";
    const prefix = value.match(/^(?:competitor|comp|market|cp)\s+(.+)$/);
    if (prefix) name = prefix[1];
    else {
      const known = KNOWN_COMPETITORS.find((competitor) => value.startsWith(competitor + " price"));
      if (known) name = known;
    }
    if (!name) continue;
    result.push({ header, competitor: titleCase(name.replace(/\bprice\b/g, "").trim()) });
  }
  return result;
}

function titleCase(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[^0-9.\-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

export function toBool(value: unknown): boolean {
  const text = String(value ?? "").trim().toLowerCase();
  return ["y", "yes", "1", "true", "kvi", "x"].includes(text);
}

export function cleanBarcode(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return text.replace(/\.0+$/, "").replace(/\s+/g, "");
}

export function buildItems(
  rows: Record<string, string>[],
  mapping: Mapping,
  competitors: CompetitorColumn[] = [],
): Item[] {
  const value = (row: Record<string, string>, field: FieldKey): string => {
    const header = mapping[field];
    if (!header) return "";
    return row[header] ?? "";
  };

  const items: Item[] = [];
  rows.forEach((row, index) => {
    const barcode = cleanBarcode(value(row, "barcode"));
    const name = String(value(row, "name") || "").trim();
    const itemNumber = String(value(row, "itemNumber") || "").trim();
    if (!barcode && !name && !itemNumber) return;

    const competitorPrices: Record<string, number> = {};
    for (const column of competitors) {
      const price = toNumber(row[column.header]);
      if (price !== null && price > 0) competitorPrices[column.competitor] = price;
    }

    items.push({
      id: `cat-${barcode || index}-${Math.random().toString(36).slice(2, 8)}`,
      itemNumber,
      barcode,
      extraBarcodes: [],
      name: name || itemNumber || barcode,
      brand: String(value(row, "brand") || "").trim(),
      category: String(value(row, "category") || "").trim(),
      baseUnit: "PCS",
      conversionFactor: toNumber(value(row, "conversionFactor")) ?? 1,
      stock: toNumber(value(row, "stock")) ?? 0,
      outerStock: toNumber(value(row, "outerStock")) ?? 0,
      cost: toNumber(value(row, "cost")),
      wac: toNumber(value(row, "wac")),
      price: toNumber(value(row, "price")),
      taxRate: toNumber(value(row, "taxRate")),
      isKvi: toBool(value(row, "isKvi")),
      dailySales: toNumber(value(row, "dailySales")),
      sales7d: toNumber(value(row, "sales7d")),
      sales30d: toNumber(value(row, "sales30d")),
      sales90d: toNumber(value(row, "sales90d")),
      packSize: toNumber(value(row, "packSize")) ?? 1,
      moq: toNumber(value(row, "moq")) ?? 1,
      openPoQty: toNumber(value(row, "openPoQty")) ?? 0,
      supplierName: String(value(row, "supplierName") || "").trim(),
      expiryDays: toNumber(value(row, "expiryDays")),
      imageUrl: "",
      imageSource: "",
      imageConfidence: null,
      competitorPrices,
    });
  });
  return items;
}

export function emptyItem(): Item {
  return {
    id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    itemNumber: "",
    barcode: "",
    extraBarcodes: [],
    name: "New item",
    brand: "",
    category: "",
    baseUnit: "PCS",
    conversionFactor: 1,
    stock: 0,
    outerStock: 0,
    cost: null,
    wac: null,
    price: null,
    taxRate: null,
    isKvi: false,
    dailySales: null,
    sales7d: null,
    sales30d: null,
    sales90d: null,
    packSize: 1,
    moq: 1,
    openPoQty: 0,
    supplierName: "",
    expiryDays: null,
    imageUrl: "",
    imageSource: "",
    imageConfidence: null,
    competitorPrices: {},
  };
}
