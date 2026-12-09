import { refreshImageRasters } from "@/lib/label-image";
import { buildZpl } from "@/lib/zpl";
import type { ImageElement, LabelDesign } from "@/lib/zpl";

/**
 * Web-to-print engine for batches.
 *
 * A template is a normal label design whose text and barcode payloads can contain
 * `{{field}}` tokens. One row of data is merged into the design, then the result is
 * compiled to one raw ZPL job that is written straight to a Zebra printer over
 * WebUSB or Web Serial.
 */

export type BatchFieldKey = "sku" | "itemName" | "barcode" | "price";

export type BatchFieldDef = { key: BatchFieldKey; label: string; token: string; aliases: string[] };

export const BATCH_FIELDS: BatchFieldDef[] = [
  {
    key: "sku",
    label: "SKU",
    token: "{{sku}}",
    aliases: ["sku", "itemcode", "code", "plu", "itemno", "itemnumber", "productcode", "stockcode"],
  },
  {
    key: "itemName",
    label: "Item name",
    token: "{{itemName}}",
    aliases: ["itemname", "name", "description", "productname", "itemdescription", "product", "title"],
  },
  {
    key: "barcode",
    label: "Barcode",
    token: "{{barcode}}",
    aliases: ["barcode", "barcodeno", "barcodenumber", "upc", "ean", "eancode", "barcodevalue", "gtin"],
  },
  {
    key: "price",
    label: "Selling price",
    token: "{{price}}",
    aliases: ["price", "sellingprice", "retail", "retailprice", "sellprice", "amount", "unitprice"],
  },
];

export type BatchRow = Record<BatchFieldKey, string> & { id: string };

export type ColumnMapping = Record<BatchFieldKey, number>;

export const MAX_IMPORT_ROWS = 2000;

let rowSeq = 0;

export function batchRow(values: Partial<Record<BatchFieldKey, string>> = {}): BatchRow {
  rowSeq += 1;
  return {
    id: `row-${Date.now().toString(36)}-${rowSeq}`,
    sku: values.sku ?? "",
    itemName: values.itemName ?? "",
    barcode: values.barcode ?? "",
    price: values.price ?? "",
  };
}

export function sampleRows(): BatchRow[] {
  return [
    batchRow({ sku: "100245", itemName: "Al Madina Basmati Rice 5 kg", barcode: "6291100110018", price: "42.50" }),
    batchRow({ sku: "100312", itemName: "Al Madina Sunflower Oil 1.8 L", barcode: "6291100110025", price: "18.75" }),
    batchRow({ sku: "100488", itemName: "Al Madina Vermicelli 500 g", barcode: "6291100110032", price: "5.25" }),
  ];
}

function normalizeHeader(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True when the first row looks like column names rather than data. */
export function looksLikeHeaderRow(cells: string[]) {
  return cells.some((cell) => {
    const header = normalizeHeader(cell);
    if (!header) return false;
    return BATCH_FIELDS.some(
      (field) => field.aliases.includes(header) || field.aliases.some((alias) => header.startsWith(alias)),
    );
  });
}

/** Split CSV, TSV or semicolon text, honouring quoted cells and newlines. */
export function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!clean.trim()) return [];

  const firstLine = clean.split("\n", 1)[0] ?? "";
  const countOutsideQuotes = (delimiter: string) => {
    let quoted = false;
    let count = 0;
    for (const char of firstLine) {
      if (char === '"') quoted = !quoted;
      else if (!quoted && char === delimiter) count += 1;
    }
    return count;
  };
  const delimiter = ["\t", ",", ";"].reduce((best, candidate) =>
    countOutsideQuotes(candidate) > countOutsideQuotes(best) ? candidate : best,
  );

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  rows.push(row);

  return rows
    .map((cells) => cells.map((value) => value.trim()))
    .filter((cells) => cells.some((value) => value !== ""));
}

/** Heuristic column mapping from the header row. */
export function guessMapping(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: ColumnMapping = { sku: -1, itemName: -1, barcode: -1, price: -1 };
  const used = new Set<number>();

  const scored = BATCH_FIELDS.flatMap((field) =>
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

export function rowsFromMatrix(
  matrix: string[][],
  hasHeader: boolean,
  mapping: ColumnMapping,
): BatchRow[] {
  const start = hasHeader ? 1 : 0;
  return matrix.slice(start, start + MAX_IMPORT_ROWS).map((cells) => {
    const read = (key: BatchFieldKey) => {
      const index = mapping[key];
      return index >= 0 ? (cells[index] ?? "").trim() : "";
    };
    return batchRow({ sku: read("sku"), itemName: read("itemName"), barcode: read("barcode"), price: read("price") });
  }).filter((row) => row.sku || row.itemName || row.barcode || row.price);
}

function fillTokens(value: string, row: BatchRow) {
  return value.replace(/\{\{\s*([a-zA-Z ]+?)\s*\}\}/g, (match, name: string) => {
    const key = normalizeHeader(name);
    const field = BATCH_FIELDS.find((item) => normalizeHeader(item.key) === key || item.aliases.includes(key));
    return field ? row[field.key] : match;
  });
}

/** Merge one row of data into a template design. */
export function mergeDesign(design: LabelDesign, row: BatchRow): LabelDesign {
  return {
    ...design,
    elements: design.elements.map((element) => {
      if (element.type === "text") return { ...element, text: fillTokens(element.text, row) };
      if (element.type === "barcode" || element.type === "qr") {
        return { ...element, data: fillTokens(element.data, row) };
      }
      return element;
    }),
  };
}

/** Rebuild 1-bit rasters for templates saved with image sources only. */
export async function hydrateDesign(design: LabelDesign): Promise<LabelDesign> {
  const images = design.elements.filter((element): element is ImageElement => element.type === "image");
  if (images.length === 0) return design;
  const refreshed = new Map((await refreshImageRasters(images)).map((element) => [element.id, element]));
  return { ...design, elements: design.elements.map((element) => refreshed.get(element.id) ?? element) };
}

export function buildBatchZpl(design: LabelDesign, rows: BatchRow[]): string {
  return rows.map((row) => buildZpl(mergeDesign(design, row))).join("\n");
}

export function downloadBatchPrn(design: LabelDesign, rows: BatchRow[]) {
  const zpl = buildBatchZpl(design, rows);
  const blob = new Blob([zpl], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `labels-${rows.length}-${design.widthIn}x${design.heightIn}in.prn`;
  anchor.click();
  URL.revokeObjectURL(url);
}
