import type { CategoryPricingRule, PricingStrategy } from "@/lib/catalogue/types";

type FamilyDefaults = { targetGpPct: number; minGpPct: number; maxGpPct: number };

const FAMILIES: { key: string; match: RegExp; defaults: FamilyDefaults }[] = [
  { key: "dairy", match: /dairy|milk|laban|cheese|yogh?urt|butter|cream|chilled|egg/i, defaults: { targetGpPct: 22, minGpPct: 14, maxGpPct: 35 } },
  { key: "bakery", match: /bakery|bread|bake|pastry|cake/i, defaults: { targetGpPct: 26, minGpPct: 15, maxGpPct: 42 } },
  { key: "beverages", match: /beverage|drink|juice|water|soda|soft drink|tea|coffee|energy|malt/i, defaults: { targetGpPct: 24, minGpPct: 12, maxGpPct: 38 } },
  { key: "snacks", match: /snack|confection|chocolate|biscuit|cookie|chip|crisp|candy|sweet|wafer|spread|jam|honey|breakfast/i, defaults: { targetGpPct: 28, minGpPct: 16, maxGpPct: 45 } },
  { key: "grains", match: /grain|rice|pasta|noodle|flour|pulse|lentil|sugar|salt|cereal/i, defaults: { targetGpPct: 18, minGpPct: 10, maxGpPct: 28 } },
  { key: "pantry", match: /pantry|canned|can\b|sauce|condiment|soup|vinegar|tuna|bean|pickle|instant|stock cube/i, defaults: { targetGpPct: 20, minGpPct: 11, maxGpPct: 32 } },
  { key: "oils", match: /oil|ghee|shortening|fat/i, defaults: { targetGpPct: 16, minGpPct: 8, maxGpPct: 25 } },
  { key: "personal-care", match: /personal|care|beauty|cosmetic|skin|hair|shampoo|soap|deodor|oral|shave/i, defaults: { targetGpPct: 32, minGpPct: 18, maxGpPct: 50 } },
  { key: "household", match: /household|home|clean|deter|laundry|paper|kitchen|foil|storage|air freshener/i, defaults: { targetGpPct: 26, minGpPct: 14, maxGpPct: 40 } },
  { key: "frozen", match: /frozen|ice cream|icecream|chilled meat|ready meal/i, defaults: { targetGpPct: 24, minGpPct: 13, maxGpPct: 38 } },
  { key: "meat", match: /meat|chicken|beef|lamb|mutton|fish|seafood|poultry/i, defaults: { targetGpPct: 20, minGpPct: 11, maxGpPct: 32 } },
  { key: "produce", match: /produce|fruit|vegetable|veg\b|fresh|herb/i, defaults: { targetGpPct: 25, minGpPct: 13, maxGpPct: 40 } },
  { key: "baby", match: /baby|infant|toddler|diaper|formula/i, defaults: { targetGpPct: 22, minGpPct: 12, maxGpPct: 34 } },
  { key: "pet", match: /pet|animal|cat\b|dog\b/i, defaults: { targetGpPct: 24, minGpPct: 13, maxGpPct: 38 } },
  { key: "tobacco", match: /tobacco|cigarette|vape|smoke/i, defaults: { targetGpPct: 12, minGpPct: 6, maxGpPct: 18 } },
];

const FALLBACK: FamilyDefaults = { targetGpPct: 22, minGpPct: 12, maxGpPct: 38 };
export const UNCATEGORISED = "Uncategorised";
export const DEFAULT_STRATEGY: PricingStrategy = "margin";
export const DEFAULT_UNDERCUT_PCT = 2;
export const DEFAULT_MAX_CHANGE_PCT = 15;

export function familyKey(category: string): string {
  const value = category.trim();
  if (!value) return "other";
  const hit = FAMILIES.find((family) => family.match.test(value));
  return hit ? hit.key : "other";
}

export function familyDefaults(category: string): FamilyDefaults {
  const key = familyKey(category);
  return FAMILIES.find((family) => family.key === key)?.defaults ?? FALLBACK;
}

type RuleInput = Pick<CategoryPricingRule, "category" | "targetGpPct" | "minGpPct" | "maxGpPct"> &
  Partial<CategoryPricingRule>;

function withDefaults(rule: RuleInput): CategoryPricingRule {
  return {
    ...rule,
    strategy: rule.strategy ?? DEFAULT_STRATEGY,
    undercutPct: rule.undercutPct ?? DEFAULT_UNDERCUT_PCT,
    maxChangePct: rule.maxChangePct ?? DEFAULT_MAX_CHANGE_PCT,
  };
}

export function defaultRule(category: string): CategoryPricingRule {
  return withDefaults({ category: category.trim() || UNCATEGORISED, ...familyDefaults(category) });
}

export function resolveRule(rules: CategoryPricingRule[], category: string): CategoryPricingRule {
  const clean = category.trim() || UNCATEGORISED;
  const lower = clean.toLowerCase();
  const exact = rules.find((rule) => rule.category.trim().toLowerCase() === lower);
  if (exact) return withDefaults({ ...exact, category: clean });

  const family = familyKey(clean);
  if (family !== "other") {
    const related = rules.find((rule) => rule.category.trim() && familyKey(rule.category) === family);
    if (related) return { ...withDefaults(related), category: clean };
  }
  return withDefaults({ category: clean, ...familyDefaults(clean) });
}

/** Adds one rule for every catalogue category, keeping edited rules untouched. */
export function syncRulesWithCategories(
  rules: CategoryPricingRule[],
  categories: string[],
): CategoryPricingRule[] {
  const known = new Set(rules.map((rule) => rule.category.trim().toLowerCase()));
  const missing = categories.filter((category) => !known.has(category.trim().toLowerCase()));
  if (missing.length === 0) return rules;
  return [...rules, ...missing.map((category) => defaultRule(category))];
}

export function ruleCoverage(
  rules: CategoryPricingRule[],
  categories: string[],
): { covered: number; total: number; missing: string[] } {
  const known = new Set(rules.map((rule) => rule.category.trim().toLowerCase()));
  const missing = categories.filter((category) => !known.has(category.trim().toLowerCase()));
  return { covered: categories.length - missing.length, total: categories.length, missing };
}

export function categoriesOf(items: { category: string }[]): string[] {
  const set = new Set<string>();
  for (const item of items) if (item.category.trim()) set.add(item.category.trim());
  return Array.from(set).sort();
}
