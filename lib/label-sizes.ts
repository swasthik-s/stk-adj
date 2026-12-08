export type LabelSizeCategory =
  | "Shipping"
  | "Logistics"
  | "Retail"
  | "Shelf & bin"
  | "Jewelry & small"
  | "Roll labels";

export type LabelSize = {
  id: string;
  widthIn: number;
  heightIn: number;
  category: LabelSizeCategory;
  name: string;
};

function id(widthIn: number, heightIn: number) {
  return `${widthIn}x${heightIn}`;
}

function name(widthIn: number, heightIn: number) {
  return `${widthIn} × ${heightIn} in`;
}

const NAMED: Array<{ w: number; h: number; category: LabelSizeCategory }> = [
  { w: 4, h: 6, category: "Shipping" },
  { w: 4, h: 6.5, category: "Shipping" },
  { w: 4, h: 8, category: "Shipping" },
  { w: 6, h: 4, category: "Shipping" },
  { w: 8, h: 4, category: "Shipping" },
  { w: 8, h: 6, category: "Shipping" },
  { w: 6, h: 8, category: "Shipping" },
  { w: 4, h: 4, category: "Shipping" },
  { w: 4, h: 3, category: "Shipping" },
  { w: 4, h: 2, category: "Shipping" },
  { w: 4, h: 2.5, category: "Shipping" },
  { w: 3, h: 5, category: "Shipping" },
  { w: 2.25, h: 4, category: "Logistics" },
  { w: 4, h: 10, category: "Logistics" },
  { w: 6, h: 6, category: "Logistics" },
  { w: 7, h: 5, category: "Logistics" },
  { w: 5, h: 3, category: "Logistics" },
  { w: 2.4, h: 1.5, category: "Logistics" },
  { w: 1.5, h: 1, category: "Retail" },
  { w: 2, h: 1, category: "Retail" },
  { w: 2, h: 1.25, category: "Retail" },
  { w: 2.25, h: 1.25, category: "Retail" },
  { w: 2.5, h: 1.5, category: "Retail" },
  { w: 2.625, h: 1, category: "Retail" },
  { w: 3, h: 1.5, category: "Retail" },
  { w: 3, h: 2, category: "Retail" },
  { w: 3.5, h: 2, category: "Retail" },
  { w: 4, h: 1.5, category: "Shelf & bin" },
  { w: 4, h: 1, category: "Shelf & bin" },
  { w: 3, h: 1, category: "Shelf & bin" },
  { w: 6, h: 1, category: "Shelf & bin" },
  { w: 6, h: 2, category: "Shelf & bin" },
  { w: 8, h: 1, category: "Shelf & bin" },
  { w: 8, h: 2, category: "Shelf & bin" },
  { w: 2.75, h: 1.25, category: "Shelf & bin" },
  { w: 1.25, h: 1, category: "Jewelry & small" },
  { w: 1, h: 0.5, category: "Jewelry & small" },
  { w: 1.25, h: 0.5, category: "Jewelry & small" },
  { w: 1.5, h: 0.75, category: "Jewelry & small" },
  { w: 0.75, h: 0.5, category: "Jewelry & small" },
  { w: 2, h: 0.5, category: "Jewelry & small" },
];

const WIDTHS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 4, 4.25, 4.5, 5, 6, 8];
const HEIGHTS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8];

const generated: LabelSize[] = [];

for (const widthIn of WIDTHS) {
  for (const heightIn of HEIGHTS) {
    const area = widthIn * heightIn;
    if (area > 48) continue; // skip impractical combos such as 8 × 8 in
    generated.push({
      id: id(widthIn, heightIn),
      widthIn,
      heightIn,
      category: heightIn >= widthIn ? "Roll labels" : "Shelf & bin",
      name: name(widthIn, heightIn),
    });
  }
}

const named: LabelSize[] = NAMED.map((entry) => ({
  id: id(entry.w, entry.h),
  widthIn: entry.w,
  heightIn: entry.h,
  category: entry.category,
  name: name(entry.w, entry.h),
}));

const byId = new Map<string, LabelSize>();
for (const size of generated) byId.set(size.id, size);
for (const size of named) byId.set(size.id, size);

export const LABEL_SIZES: LabelSize[] = [...byId.values()].sort(
  (a, b) => a.widthIn - b.widthIn || a.heightIn - b.heightIn,
);

export const LABEL_SIZES_BY_CATEGORY = LABEL_SIZES.reduce<Record<string, LabelSize[]>>((groups, size) => {
  (groups[size.category] ??= []).push(size);
  return groups;
}, {});

export const DEFAULT_LABEL_SIZE = LABEL_SIZES.find((size) => size.id === "4x6") ?? LABEL_SIZES[0];

export function getLabelSize(sizeId: string): LabelSize {
  return LABEL_SIZES.find((size) => size.id === sizeId) ?? DEFAULT_LABEL_SIZE;
}

export function labelSizeDetail(size: LabelSize) {
  return `${Math.round(size.widthIn * 25.4)} × ${Math.round(size.heightIn * 25.4)} mm`;
}
