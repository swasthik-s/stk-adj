import { calcMarginPct } from "@/lib/catalogue/retail-math";
import type { Item } from "@/lib/catalogue/types";

export type RiskTone = "danger" | "warning" | "default" | "success";

export type MarginBand = { label: string; count: number; tone: RiskTone };

export type RiskSignal = { key: string; label: string; count: number; tone: RiskTone; hint: string };

export type CategorySlice = {
  category: string;
  skus: number;
  value: number;
  sharePct: number;
  avgGp: number | null;
  attention: number;
};

export type ValueSku = { id: string; name: string; value: number; sharePct: number; coverDays: number | null };

export type CatalogAnalytics = {
  skus: number;
  categoryCount: number;
  categories: CategorySlice[];
  inventoryValue: number;
  retailValue: number;
  potentialGpValue: number;
  avgGp: number | null;
  weightedGp: number | null;
  imageCoverage: number;
  attention: number;
  stockUnits: number;
  dailyUnits: number;
  avgCoverDays: number | null;
  marginBands: MarginBand[];
  noGp: number;
  risk: RiskSignal[];
  negativeStock: number;
  stockout: number;
  lowCover: number;
  overstock: number;
  expiring: number;
  noVelocity: number;
  deadStockValue: number;
  missingCost: number;
  missingImage: number;
  missingBarcode: number;
  topValue: ValueSku[];
  concentrationTopPct: number;
};

const TOP_N = 10;
const OVERSTOCK_DAYS = 90;

function emptyAnalytics(): CatalogAnalytics {
  return {
    skus: 0,
    categoryCount: 0,
    categories: [],
    inventoryValue: 0,
    retailValue: 0,
    potentialGpValue: 0,
    avgGp: null,
    weightedGp: null,
    imageCoverage: 0,
    attention: 0,
    stockUnits: 0,
    dailyUnits: 0,
    avgCoverDays: null,
    marginBands: [
      { label: "Negative", count: 0, tone: "danger" },
      { label: "0–10%", count: 0, tone: "warning" },
      { label: "10–20%", count: 0, tone: "default" },
      { label: "20–30%", count: 0, tone: "success" },
      { label: "30%+", count: 0, tone: "success" },
    ],
    noGp: 0,
    risk: [],
    negativeStock: 0,
    stockout: 0,
    lowCover: 0,
    overstock: 0,
    expiring: 0,
    noVelocity: 0,
    deadStockValue: 0,
    missingCost: 0,
    missingImage: 0,
    missingBarcode: 0,
    topValue: [],
    concentrationTopPct: 0,
  };
}

/**
 * One linear pass over the catalogue: values, margin bands, stock risk and
 * category performance. It does not sort the whole array, so large imports stay
 * interactive.
 */
export function analyzeCatalogue(
  items: Item[],
  { lowCoverDays = 7, expiryWarningDays = 21, requireImage = true } = {},
): CatalogAnalytics {
  if (items.length === 0) return emptyAnalytics();

  let inventoryValue = 0;
  let retailValue = 0;
  let pricedStockCost = 0;
  let gpSum = 0;
  let gpCount = 0;
  let gpValueSum = 0;
  let gpValueWeight = 0;
  let withImage = 0;
  let attention = 0;
  let stockUnits = 0;
  let dailyUnits = 0;
  let negativeStock = 0;
  let stockout = 0;
  let lowCover = 0;
  let overstock = 0;
  let expiring = 0;
  let noVelocity = 0;
  let deadStockValue = 0;
  let missingCost = 0;
  let missingImage = 0;
  let missingBarcode = 0;

  const bands = [0, 0, 0, 0, 0];
  let noGp = 0;

  const byCategory = new Map<string, { skus: number; value: number; gpSum: number; gpCount: number; attention: number }>();
  const top: ValueSku[] = [];

  for (const item of items) {
    const stock = item.stock ?? 0;
    const positiveStock = Math.max(0, stock);
    const cost = item.cost;
    const price = item.price;
    const daily = item.dailySales ?? 0;

    const stockValue = cost !== null && cost > 0 ? positiveStock * cost : 0;
    const retail = price !== null && price > 0 ? positiveStock * price : 0;
    if (retail > 0 && cost !== null && cost > 0) pricedStockCost += positiveStock * cost;
    inventoryValue += stockValue;
    retailValue += retail;
    stockUnits += positiveStock;
    dailyUnits += daily;

    const gp = calcMarginPct(cost, price);
    if (gp === null) {
      noGp += 1;
    } else {
      gpSum += gp;
      gpCount += 1;
      gpValueSum += stockValue * gp;
      gpValueWeight += stockValue;
      if (gp < 0) bands[0] += 1;
      else if (gp < 10) bands[1] += 1;
      else if (gp < 20) bands[2] += 1;
      else if (gp < 30) bands[3] += 1;
      else bands[4] += 1;
    }

    const cover = daily > 0 ? positiveStock / daily : null;
    let flagged = false;

    if (cost === null || cost <= 0) {
      missingCost += 1;
      flagged = true;
    }
    if (stock < 0) {
      negativeStock += 1;
      flagged = true;
    }
    if (daily > 0 && positiveStock <= 0) stockout += 1;
    if (cover !== null && cover < lowCoverDays) {
      lowCover += 1;
      flagged = true;
    }
    if (cover !== null && cover > OVERSTOCK_DAYS) overstock += 1;
    if (daily <= 0 && positiveStock > 0) {
      noVelocity += 1;
      deadStockValue += stockValue;
    }
    if (item.expiryDays !== null && item.expiryDays <= expiryWarningDays) {
      expiring += 1;
      flagged = true;
    }
    if (item.imageUrl) withImage += 1;
    else {
      missingImage += 1;
      if (requireImage) flagged = true;
    }
    if (!item.barcode.trim()) missingBarcode += 1;
    if (flagged) attention += 1;

    const category = item.category.trim() || "Uncategorised";
    let slice = byCategory.get(category);
    if (!slice) {
      slice = { skus: 0, value: 0, gpSum: 0, gpCount: 0, attention: 0 };
      byCategory.set(category, slice);
    }
    slice.skus += 1;
    slice.value += stockValue;
    if (flagged) slice.attention += 1;
    if (gp !== null) {
      slice.gpSum += gp;
      slice.gpCount += 1;
    }

    if (stockValue > 0) {
      const entry: ValueSku = { id: item.id, name: item.name, value: stockValue, sharePct: 0, coverDays: cover };
      if (top.length < TOP_N || stockValue > top[top.length - 1].value) {
        let at = top.length;
        while (at > 0 && top[at - 1].value < stockValue) at -= 1;
        top.splice(at, 0, entry);
        if (top.length > TOP_N) top.pop();
      }
    }
  }

  const avgGp = gpCount > 0 ? gpSum / gpCount : null;
  const weightedGp = gpValueWeight > 0 ? gpValueSum / gpValueWeight : null;
  const topValueSum = top.reduce((sum, entry) => sum + entry.value, 0);
  for (const entry of top) entry.sharePct = inventoryValue > 0 ? (entry.value / inventoryValue) * 100 : 0;

  const categories: CategorySlice[] = Array.from(byCategory.entries())
    .map(([category, slice]) => ({
      category,
      skus: slice.skus,
      value: slice.value,
      sharePct: inventoryValue > 0 ? (slice.value / inventoryValue) * 100 : 0,
      avgGp: slice.gpCount > 0 ? slice.gpSum / slice.gpCount : null,
      attention: slice.attention,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  return {
    skus: items.length,
    categoryCount: byCategory.size,
    categories,
    inventoryValue,
    retailValue,
    potentialGpValue: retailValue - pricedStockCost,
    avgGp,
    weightedGp,
    imageCoverage: Math.round((withImage / items.length) * 100),
    attention,
    stockUnits,
    dailyUnits,
    avgCoverDays: dailyUnits > 0 ? stockUnits / dailyUnits : null,
    marginBands: [
      { label: "Negative", count: bands[0], tone: "danger" },
      { label: "0–10%", count: bands[1], tone: "warning" },
      { label: "10–20%", count: bands[2], tone: "default" },
      { label: "20–30%", count: bands[3], tone: "success" },
      { label: "30%+", count: bands[4], tone: "success" },
    ],
    noGp,
    risk: [
      { key: "negative", label: "Negative stock", count: negativeStock, tone: "danger", hint: "Below zero on hand" },
      { key: "stockout", label: "Stockout at zero", count: stockout, tone: "danger", hint: "Selling items with no stock" },
      { key: "low_cover", label: `Low cover (<${lowCoverDays}d)`, count: lowCover, tone: "warning", hint: "Runs out before the next delivery" },
      { key: "overstock", label: `Overstock (>${OVERSTOCK_DAYS}d)`, count: overstock, tone: "warning", hint: "Capital tied up for months" },
      { key: "expiry", label: `Expiring (≤${expiryWarningDays}d)`, count: expiring, tone: "warning", hint: "Wastage risk on the shelf" },
      { key: "velocity", label: "No velocity", count: noVelocity, tone: "default", hint: "Stock with no daily sales" },
    ],
    negativeStock,
    stockout,
    lowCover,
    overstock,
    expiring,
    noVelocity,
    deadStockValue,
    missingCost,
    missingImage,
    missingBarcode,
    topValue: top,
    concentrationTopPct: inventoryValue > 0 ? (topValueSum / inventoryValue) * 100 : 0,
  };
}
