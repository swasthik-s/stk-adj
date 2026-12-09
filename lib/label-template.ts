/**
 * Free-form shelf-label templates.
 *
 * A template is a label size plus a list of absolutely positioned elements,
 * measured in millimetres. The same model is used by the studio (editing) and
 * the A4 sheet (printing), so what you design is what you print.
 */

export type TemplateElementKind = "text" | "box" | "logo";

export type TemplateElement = {
  id: string;
  kind: TemplateElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Text content. Tokens such as {name} are replaced at print time. */
  text: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  align: "left" | "center" | "right";
  color: string;
  background: string;
  borderColor: string;
  borderWidth: number;
  radius: number;
  rotation: number;
  /** Data URL for a logo element. */
  src: string;
};

export type LabelTemplate = {
  id: string;
  name: string;
  /** Label width in millimetres. */
  width: number;
  height: number;
  updatedAt: number;
  elements: TemplateElement[];
};

export type TemplateRow = { name: string; plu: string; price: string; origin: string };

export const TEMPLATE_STORAGE_KEY = "stkadj.label-templates.v1";

export const TEMPLATE_SIZES = [
  { id: "6up", label: "6-up shelf card", width: 97, height: 92.3, note: "97 × 92.3 mm · 2 × 3" },
  { id: "9up", label: "9-up small tag", width: 63.3, height: 92.3, note: "63.3 × 92.3 mm · 3 × 3" },
] as const;

export const TEMPLATE_TOKENS = [
  { token: "{name}", label: "Product name" },
  { token: "{plu}", label: "PLU" },
  { token: "{price}", label: "Price" },
  { token: "{origin}", label: "Origin" },
  { token: "{brand}", label: "Brand" },
] as const;

export function templateId() {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function elementId() {
  return `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function renderTemplateText(text: string, row: TemplateRow, brand: string) {
  return text
    .replaceAll("{name}", row.name || "Product name")
    .replaceAll("{plu}", row.plu || "0000")
    .replaceAll("{price}", row.price || "0.00")
    .replaceAll("{origin}", row.origin || "")
    .replaceAll("{brand}", brand || "AL MADINA");
}

function baseElement(patch: Partial<TemplateElement>): TemplateElement {
  return {
    id: elementId(),
    kind: "text",
    x: 4,
    y: 4,
    w: 40,
    h: 10,
    text: "Text",
    fontSize: 12,
    bold: false,
    italic: false,
    uppercase: false,
    align: "left",
    color: "#111111",
    background: "transparent",
    borderColor: "#0b6b3a",
    borderWidth: 0,
    radius: 0,
    rotation: 0,
    src: "",
    ...patch,
  };
}

export function newTemplateElement(kind: TemplateElementKind, width: number, height: number): TemplateElement {
  if (kind === "box") {
    return baseElement({
      kind: "box",
      x: width * 0.1,
      y: height * 0.1,
      w: width * 0.8,
      h: height * 0.2,
      background: "transparent",
      borderColor: "#0b6b3a",
      borderWidth: 0.5,
      radius: 2,
    });
  }
  if (kind === "logo") {
    return baseElement({ kind: "logo", x: width * 0.1, y: height * 0.06, w: width * 0.28, h: height * 0.12 });
  }
  return baseElement({
    kind: "text",
    x: width * 0.08,
    y: height * 0.3,
    w: width * 0.84,
    h: height * 0.14,
    text: "{name}",
    fontSize: 16,
    bold: true,
    uppercase: true,
  });
}

/** A ready-made market tag, scaled to the chosen label size. */
export function starterTemplate(sizeId: string, name = "Market tag"): LabelTemplate {
  const size = TEMPLATE_SIZES.find((entry) => entry.id === sizeId) ?? TEMPLATE_SIZES[1];
  const W = size.width;
  const H = size.height;
  const s = W / 97; // size factor against the 6-up width
  const green = "#0b6b3a";
  const red = "#d21a1a";
  const m = Math.round(W * 0.035 * 10) / 10;
  const innerW = W - m * 2;
  const headerH = H * 0.17;
  const priceH = H * 0.2;
  const pluW = W * 0.3;
  const pluX = W - m - pluW;
  const priceY = H - m - priceH;
  const text = (patch: Partial<TemplateElement>) => baseElement({ kind: "text", fontSize: 10 * s, ...patch });
  const box = (patch: Partial<TemplateElement>) => baseElement({ kind: "box", ...patch });

  return {
    id: templateId(),
    name,
    width: W,
    height: H,
    updatedAt: Date.now(),
    elements: [
      box({ x: m * 0.5, y: m * 0.5, w: W - m, h: H - m, borderWidth: 0.9, radius: 3.5 }),
      box({
        x: m * 0.5 + 1.1,
        y: m * 0.5 + 1.1,
        w: W - m - 2.2,
        h: H - m - 2.2,
        borderWidth: 0.25,
        radius: 2.6,
      }),
      box({ x: m, y: m + headerH, w: innerW, h: 0.5, background: green }),
      text({
        x: m,
        y: m + 2.2,
        w: innerW,
        h: headerH * 0.55,
        text: "{brand}",
        fontSize: 16 * s,
        bold: true,
        uppercase: true,
        align: "center",
        color: red,
      }),
      text({
        x: m,
        y: m + 2.6 + headerH * 0.5,
        w: innerW,
        h: headerH * 0.42,
        text: "Trusted Market Since 1971",
        fontSize: 6 * s,
        bold: true,
        uppercase: true,
        align: "center",
        color: "#1f2937",
      }),
      text({
        x: m + 1.5,
        y: m + headerH + 2,
        w: pluX - m - 5,
        h: H * 0.4,
        text: "{name}",
        fontSize: 19 * s,
        bold: true,
        uppercase: true,
        align: "left",
        color: "#000000",
      }),
      box({ x: pluX, y: m + headerH + 2, w: pluW, h: H * 0.21, borderWidth: 0.5, radius: 2, background: "#ffffff" }),
      box({ x: pluX, y: m + headerH + 2, w: pluW, h: H * 0.07, background: green, radius: 2 }),
      text({
        x: pluX,
        y: m + headerH + 2.6,
        w: pluW,
        h: H * 0.06,
        text: "PLU",
        fontSize: 7 * s,
        bold: true,
        uppercase: true,
        align: "center",
        color: "#ffffff",
      }),
      text({
        x: pluX,
        y: m + headerH + 2 + H * 0.07,
        w: pluW,
        h: H * 0.13,
        text: "{plu}",
        fontSize: 13 * s,
        bold: true,
        align: "center",
        color: "#000000",
      }),
      box({ x: m, y: priceY, w: innerW, h: priceH, borderWidth: 0.5, radius: 2, background: "#ffffff" }),
      text({
        x: m + 1.5,
        y: priceY + priceH * 0.28,
        w: W * 0.15,
        h: priceH * 0.45,
        text: "AED",
        fontSize: 9 * s,
        bold: true,
        align: "center",
        color: "#000000",
      }),
      box({ x: m + W * 0.17, y: priceY + priceH * 0.22, w: 0.5, h: priceH * 0.56, background: green }),
      text({
        x: m + W * 0.19,
        y: priceY + priceH * 0.16,
        w: innerW - W * 0.24,
        h: priceH * 0.68,
        text: "{price}",
        fontSize: 20 * s,
        bold: true,
        align: "center",
        color: red,
      }),
    ],
  };
}

function normalizeTemplate(value: unknown): LabelTemplate | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<LabelTemplate>;
  if (typeof raw.name !== "string" || !Array.isArray(raw.elements)) return null;
  if (!Number.isFinite(raw.width) || !Number.isFinite(raw.height)) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : templateId(),
    name: raw.name,
    width: Number(raw.width),
    height: Number(raw.height),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    elements: raw.elements.map((entry) => baseElement(entry as Partial<TemplateElement>)),
  };
}

function parseTemplates(raw: string | null): LabelTemplate[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeTemplate).filter((entry): entry is LabelTemplate => entry !== null);
  } catch {
    return [];
  }
}

/** Server and first-paint snapshot: no templates until the browser is ready. */
export const EMPTY_TEMPLATES: LabelTemplate[] = [];

let cache: { raw: string | null; list: LabelTemplate[] } = { raw: null, list: EMPTY_TEMPLATES };

/** Stable snapshot for useSyncExternalStore; cached by the stored raw string. */
export function templateSnapshot(): LabelTemplate[] {
  if (typeof window === "undefined") return EMPTY_TEMPLATES;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
  } catch {
    return EMPTY_TEMPLATES;
  }
  if (raw !== cache.raw) cache = { raw, list: parseTemplates(raw) };
  return cache.list;
}

export function subscribeTemplates(onChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => onChange();
  window.addEventListener("storage", handler);
  window.addEventListener("stkadj-templates", handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener("stkadj-templates", handler);
  };
}

export function loadTemplates(): LabelTemplate[] {
  return templateSnapshot();
}

export function saveTemplates(templates: LabelTemplate[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
  window.dispatchEvent(new Event("stkadj-templates"));
}
