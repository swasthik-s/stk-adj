import type {
  CategoryPricingRule,
  Item,
  PricingStrategy,
  RiskRecord,
  RoundingRule,
} from "@/lib/catalogue/types";

export function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `AED ${value.toFixed(2)}`;
}

export function calcMarginPct(cost: number | null, price: number | null): number | null {
  if (cost === null || price === null || price <= 0) return null;
  return ((price - cost) / price) * 100;
}

export function applyRounding(value: number, rule: RoundingRule): number {
  if (!Number.isFinite(value) || value <= 0) return value;
  switch (rule) {
    case "0.25":
      return Math.ceil(value * 4) / 4;
    case "0.50":
      return Math.ceil(value * 2) / 2;
    case "0.95": {
      const whole = Math.floor(value);
      const candidate = whole + 0.95;
      return candidate >= value ? candidate : whole + 1.95;
    }
    case "0.99": {
      const whole = Math.floor(value);
      const candidate = whole + 0.99;
      return candidate >= value ? candidate : whole + 1.99;
    }
    default:
      return Math.round(value * 100) / 100;
  }
}

export type PriceGuardrail = "none" | "min_gp" | "max_gp" | "competitor_floor" | "change_cap";

export const STRATEGY_LABEL: Record<PricingStrategy, string> = {
  margin: "Target margin",
  match_min: "Match lowest competitor",
  undercut: "Undercut competitor",
  premium: "Premium over competitor",
  hold: "Hold shelf price",
};

export function calcProposedPrice(params: {
  cost: number | null;
  targetMarginPct: number;
  minMarginPct: number;
  maxMarginPct?: number;
  rounding: RoundingRule;
  competitorMin?: number | null;
  isKvi?: boolean;
  strategy?: PricingStrategy;
  undercutPct?: number;
  currentPrice?: number | null;
  maxChangePct?: number;
}): {
  price: number | null;
  gpPct: number | null;
  explanation: string;
  guardrail: PriceGuardrail;
  strategy: PricingStrategy;
} {
  const {
    cost,
    targetMarginPct,
    minMarginPct,
    maxMarginPct = 70,
    rounding,
    competitorMin,
    isKvi,
  } = params;
  const strategy: PricingStrategy = params.strategy ?? (isKvi ? "match_min" : "margin");

  if (cost === null || cost <= 0) {
    return { price: null, gpPct: null, explanation: "Missing valid unit cost.", guardrail: "none", strategy };
  }

  const clampedTarget = Math.min(maxMarginPct, Math.max(minMarginPct, targetMarginPct));
  const minAllowed = minMarginPct >= 100 ? cost : cost / (1 - minMarginPct / 100);
  const maxAllowed = maxMarginPct >= 100 ? cost : cost / (1 - maxMarginPct / 100);
  const competitor =
    competitorMin !== null && competitorMin !== undefined && competitorMin > 0 ? competitorMin : null;
  const undercut = Math.max(0, params.undercutPct ?? 2);

  let raw = cost / (1 - clampedTarget / 100);
  let guardrail: PriceGuardrail = "none";
  let competitorCap: number | null = null;
  const notes: string[] = [];

  switch (strategy) {
    case "match_min":
      if (competitor) {
        raw = competitor;
        competitorCap = competitor;
        notes.push(`matched ${formatMoney(competitor)}`);
      } else {
        notes.push("no competitor price, held at target margin");
      }
      break;
    case "undercut":
      if (competitor) {
        raw = competitor * (1 - undercut / 100);
        competitorCap = raw;
        notes.push(`${undercut}% under ${formatMoney(competitor)}`);
      } else {
        notes.push("no competitor price, held at target margin");
      }
      break;
    case "premium":
      if (competitor) {
        raw = competitor * (1 + undercut / 100);
        notes.push(`${undercut}% above ${formatMoney(competitor)}`);
      } else {
        notes.push("no competitor price, held at target margin");
      }
      break;
    case "hold":
      raw = params.currentPrice && params.currentPrice > 0 ? params.currentPrice : raw;
      notes.push("held at current shelf price");
      break;
    default:
      notes.push(`target ${clampedTarget.toFixed(1)}% GP`);
      if (isKvi && competitor) {
        if (competitor >= minAllowed) {
          raw = Math.min(raw, competitor);
          competitorCap = competitor;
          notes.push("KVI capped at lowest competitor");
        } else {
          guardrail = "competitor_floor";
          notes.push(`${formatMoney(competitor)} is below the ${minMarginPct}% floor`);
        }
      }
  }

  if (raw < minAllowed) {
    raw = minAllowed;
    if (guardrail === "none") guardrail = "min_gp";
    notes.push(`floor ${minMarginPct}% GP`);
  } else if (raw > maxAllowed) {
    raw = maxAllowed;
    if (guardrail === "none") guardrail = "max_gp";
    notes.push(`cap ${maxMarginPct}% GP`);
  }

  const changeCap = params.maxChangePct ?? 0;
  const current = params.currentPrice ?? null;
  if (changeCap > 0 && current !== null && current > 0) {
    const low = current * (1 - changeCap / 100);
    const high = current * (1 + changeCap / 100);
    if (raw < low) {
      raw = low;
      guardrail = "change_cap";
      notes.push(`limited to −${changeCap}% vs shelf price`);
    } else if (raw > high) {
      raw = high;
      guardrail = "change_cap";
      notes.push(`limited to +${changeCap}% vs shelf price`);
    }
  }

  let rounded = applyRounding(raw, rounding);
  const competitiveCeiling = competitorCap ?? Infinity;
  const changeCeiling = changeCap > 0 && current !== null && current > 0 ? current * (1 + changeCap / 100) : Infinity;
  const ceiling = Math.min(competitiveCeiling, changeCeiling);
  if (Number.isFinite(ceiling) && rounded > ceiling) {
    rounded = applyRounding(Math.min(raw, ceiling), "none");
    notes.push("price point trimmed to stay inside the cap");
  }

  return {
    price: rounded,
    gpPct: calcMarginPct(cost, rounded),
    explanation: `${STRATEGY_LABEL[strategy]} · ${notes.join("; ")}.`,
    guardrail,
    strategy,
  };
}

export function calcCompetitorStats(item: Item): {
  avg: number | null;
  min: number | null;
  minCompetitor: string | null;
  gapPct: number | null;
  priceIndex: number | null;
} {
  const entries = Object.entries(item.competitorPrices ?? {}).filter(
    ([, price]) => Number.isFinite(price) && price > 0,
  );
  if (entries.length === 0) return { avg: null, min: null, minCompetitor: null, gapPct: null, priceIndex: null };
  let min = Infinity;
  let minCompetitor = "";
  let sum = 0;
  for (const [competitor, price] of entries) {
    sum += price;
    if (price < min) {
      min = price;
      minCompetitor = competitor;
    }
  }
  const avg = sum / entries.length;
  const gapPct = item.price && item.price > 0 ? ((item.price - min) / min) * 100 : null;
  const priceIndex = item.price && item.price > 0 ? (item.price / avg) * 100 : null;
  return { avg, min, minCompetitor, gapPct, priceIndex };
}

/** Groups every barcode (primary and alternate) that points to more than one item. */
export function findDuplicateBarcodes(items: Item[]): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  const add = (barcode: string, item: Item) => {
    const key = barcode.trim();
    if (!key) return;
    const list = groups.get(key) ?? [];
    if (!list.some((entry) => entry.id === item.id)) list.push(item);
    groups.set(key, list);
  };
  for (const item of items) {
    add(item.barcode, item);
    for (const extra of item.extraBarcodes ?? []) add(extra.barcode, item);
  }
  const duplicates = new Map<string, Item[]>();
  for (const [barcode, list] of groups.entries()) if (list.length > 1) duplicates.set(barcode, list);
  return duplicates;
}

export function findSimilarNames(items: Item[]): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = item.name
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const duplicates = new Map<string, Item[]>();
  for (const [name, list] of groups.entries()) if (list.length > 1) duplicates.set(name, list);
  return duplicates;
}

export type BundleBreakSuggestion = {
  item: Item;
  bundlesToBreak: number;
  piecesAdded: number;
  resultingPcsStock: number;
  remainingOuterStock: number;
  totalCostReconciled: number | null;
};

export function calcBundleBreakSuggestions(items: Item[]): BundleBreakSuggestion[] {
  const suggestions: BundleBreakSuggestion[] = [];
  for (const item of items) {
    const pcsStock = item.stock;
    const outerStock = item.outerStock;
    const conversion = item.conversionFactor > 1 ? item.conversionFactor : 1;
    if (pcsStock < 0 && outerStock > 0 && conversion > 1) {
      const bundlesNeeded = Math.ceil(Math.abs(pcsStock) / conversion);
      const bundlesToBreak = Math.min(bundlesNeeded, outerStock);
      const piecesAdded = bundlesToBreak * conversion;
      suggestions.push({
        item,
        bundlesToBreak,
        piecesAdded,
        resultingPcsStock: pcsStock + piecesAdded,
        remainingOuterStock: outerStock - bundlesToBreak,
        totalCostReconciled: item.cost !== null ? Math.round(piecesAdded * item.cost * 100) / 100 : null,
      });
    }
  }
  return suggestions;
}

export function analyzeRisks(items: Item[], lowMarginThreshold = 10, expiryWarningDays = 21): RiskRecord[] {
  const risks: RiskRecord[] = [];
  const duplicates = findDuplicateBarcodes(items);

  for (const item of items) {
    const daily = item.dailySales ?? 0;

    if (item.price !== null && item.cost !== null && item.cost > 0 && item.price < item.cost) {
      const unitLoss = item.cost - item.price;
      const impact = daily > 0 ? unitLoss * daily * 30 : unitLoss * Math.max(1, item.stock);
      risks.push({
        id: `${item.id}-below-cost`,
        item,
        category: "Pricing",
        type: "Selling Below Cost",
        severity: "Critical",
        evidence: `Price ${formatMoney(item.price)} < cost ${formatMoney(item.cost)} (GP ${calcMarginPct(item.cost, item.price)?.toFixed(1)}%).`,
        financialImpact: impact,
        suggestedAction: "Raise the selling price above cost in the Repricer, or correct the unit cost.",
      });
    } else {
      const gp = calcMarginPct(item.cost, item.price);
      if (gp !== null && gp >= 0 && gp < lowMarginThreshold) {
        risks.push({
          id: `${item.id}-low-margin`,
          item,
          category: "Pricing",
          type: "Low GP Margin",
          severity: "Medium",
          evidence: `Current GP is ${gp.toFixed(1)}%, below the ${lowMarginThreshold}% guardrail.`,
          financialImpact: null,
          suggestedAction: "Review price positioning or the supplier cost in the Repricer.",
        });
      }
    }

    if (item.cost === null || item.cost <= 0) {
      risks.push({
        id: `${item.id}-missing-cost`,
        item,
        category: "Pricing",
        type: "Missing / Zero Cost",
        severity: "High",
        evidence: "Unit cost is missing or zero, so GP and repricing cannot run.",
        financialImpact: null,
        suggestedAction: "Update the unit cost from the latest GRN in Item Fixer.",
      });
    }

    if (item.stock < 0) {
      const hasOuter = item.outerStock > 0 && item.conversionFactor > 1;
      risks.push({
        id: `${item.id}-neg-stock`,
        item,
        category: "Inventory",
        type: "Negative Stock",
        severity: "Critical",
        evidence: `On-hand PCS stock is ${item.stock}${hasOuter ? ` (outer stock ${item.outerStock} × ${item.conversionFactor})` : ""}.`,
        financialImpact: item.cost ? Math.abs(item.stock) * item.cost : null,
        suggestedAction: hasOuter
          ? "Run Bundle Break in Item Fixer to convert outer stock to PCS."
          : "Reconcile physical stock or a pending GRN.",
      });
    }

    for (const [barcode] of duplicates) {
      if (barcode !== item.barcode.trim()) continue;
      risks.push({
        id: `${item.id}-dup-barcode-${barcode}`,
        item,
        category: "Inventory",
        type: "Duplicate Barcode",
        severity: "High",
        evidence: `Barcode ${barcode} is used by ${duplicates.get(barcode)?.length} records.`,
        financialImpact: null,
        suggestedAction: "Review and merge the duplicate records in Item Fixer.",
      });
      break;
    }

    if (item.expiryDays !== null && item.expiryDays <= expiryWarningDays) {
      const value = item.cost ? Math.max(0, item.stock) * item.cost : null;
      risks.push({
        id: `${item.id}-expiry`,
        item,
        category: "Expiry & Wastage",
        type: "Near-Expiry Inventory",
        severity: item.expiryDays <= 7 ? "Critical" : "High",
        evidence: `Expires in ${item.expiryDays} days with ${item.stock} units on hand.`,
        financialImpact: value,
        suggestedAction: "Launch a clearance markdown in the Promotion Hub.",
      });
    }

    if (daily > 0 && item.stock > daily * 60) {
      risks.push({
        id: `${item.id}-overstock`,
        item,
        category: "Expiry & Wastage",
        type: "Overstock (>60d cover)",
        severity: "Medium",
        evidence: `${item.stock} units on hand = ${(item.stock / daily).toFixed(0)} days of cover.`,
        financialImpact: item.cost ? item.stock * item.cost : null,
        suggestedAction: "Pause reordering and consider a bundle promotion.",
      });
    }

    if (item.cost && item.wac && item.wac > 0 && item.cost > item.wac * 1.15) {
      const pct = ((item.cost - item.wac) / item.wac) * 100;
      risks.push({
        id: `${item.id}-cost-spike`,
        item,
        category: "Purchasing",
        type: "Unexpected Cost Increase",
        severity: "High",
        evidence: `Latest cost ${formatMoney(item.cost)} is +${pct.toFixed(1)}% above WAC ${formatMoney(item.wac)}.`,
        financialImpact: (item.cost - item.wac) * Math.max(1, item.stock),
        suggestedAction: "Verify the supplier invoice and update the selling price if the cost is valid.",
      });
    }

    if (item.sales7d !== null && item.sales30d !== null && item.sales30d > 0) {
      const avg7 = item.sales7d / 7;
      const avg30 = item.sales30d / 30;
      if (avg30 >= 1 && avg7 < avg30 * 0.5) {
        risks.push({
          id: `${item.id}-sales-drop`,
          item,
          category: "Sales",
          type: "Declining Sales Velocity",
          severity: "Medium",
          evidence: `7-day average (${avg7.toFixed(1)}/day) dropped more than 50% against the 30-day average (${avg30.toFixed(1)}/day).`,
          financialImpact: null,
          suggestedAction: "Check shelf availability, the competitor price gap, or expiry.",
        });
      }
    }
  }

  const order: Record<RiskRecord["severity"], number> = { Critical: 0, High: 1, Medium: 2 };
  return risks.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function calcReplenishment(params: {
  stock: number;
  openPoQty: number;
  dailySales: number;
  leadTimeDays: number;
  safetyDays: number;
  coverDays: number;
  packSize: number;
  moq: number;
}): {
  reorderPoint: number;
  targetStock: number;
  effectiveStock: number;
  orderQty: number;
  daysOfCover: number | null;
  needsOrder: boolean;
} {
  const { stock, openPoQty, dailySales, leadTimeDays, safetyDays, coverDays, packSize, moq } = params;
  const safeDaily = Math.max(0, dailySales);
  const safePack = Math.max(1, Math.round(packSize));
  const safeMoq = Math.max(1, Math.round(moq));

  const reorderPoint = safeDaily * (leadTimeDays + safetyDays);
  const targetStock = safeDaily * (leadTimeDays + safetyDays + coverDays);
  const effectiveStock = stock + Math.max(0, openPoQty);
  const netNeeded = Math.max(0, targetStock - effectiveStock);
  const needsOrder = effectiveStock <= reorderPoint && netNeeded > 0;

  let orderQty = 0;
  if (needsOrder) {
    const withMoq = Math.max(netNeeded, safeMoq);
    orderQty = Math.ceil(withMoq / safePack) * safePack;
  }

  return {
    reorderPoint,
    targetStock,
    effectiveStock,
    orderQty,
    daysOfCover: safeDaily > 0 ? Math.max(0, effectiveStock) / safeDaily : null,
    needsOrder,
  };
}

export function ruleForCategory(rules: CategoryPricingRule[], category: string): CategoryPricingRule | undefined {
  return rules.find((rule) => rule.category.trim().toLowerCase() === category.trim().toLowerCase());
}
