import {
  BadgePercent,
  BarChart3,
  Boxes,
  ClipboardCheck,
  Database,
  FileImage,
  FileSpreadsheet,
  FileText,
  Layers3,
  LayoutGrid,
  LayoutDashboard,
  PackageSearch,
  PartyPopper,
  Printer,
  PenTool,
  Settings2,
  ShieldAlert,
  Sparkles,
  ShieldCheck,
  ShoppingCart,
  Stamp,
  Tag,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type ModuleId =
  | "overview"
  | "catalogue"
  | "pdf"
  | "image"
  | "negative"
  | "audit"
  | "fixer"
  | "images"
  | "templates"
  | "layouts"
  | "repricer"
  | "risk"
  | "orders"
  | "promotions"
  | "reports"
  | "assistant"
  | "labels"
  | "batch"
  | "sheet"
  | "studio"
  | "approvals"
  | "governance"
  | "archive"
  | "settings";

export type ModuleMeta = {
  id: ModuleId;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** Menu accelerator label, e.g. "Ctrl+1". */
  accelerator?: string;
};

export type NavGroup = { group: string; items: ModuleMeta[] };

export const MODULES: Record<ModuleId, ModuleMeta> = {
  overview: {
    id: "overview",
    label: "Overview",
    title: "Operations overview",
    description:
      "A unified workspace for document conversion, catalogue intelligence, masterlist auditing and stock-adjustment preparation.",
    icon: LayoutDashboard,
    accelerator: "Ctrl+1",
  },
  catalogue: {
    id: "catalogue",
    label: "Item master",
    title: "Catalogue & item master",
    description:
      "Import the iTrade masterlist, search and correct every item, value the stock, attach images and keep one live catalogue for all modules.",
    icon: PackageSearch,
  },
  pdf: {
    id: "pdf",
    label: "PDF to Excel",
    title: "PDF to Excel",
    description:
      "Extract invoice tables, barcodes and text from supplier PDFs, then download a formatted workbook and iTrade import files.",
    icon: FileText,
    accelerator: "Ctrl+2",
  },
  image: {
    id: "image",
    label: "Image to Excel",
    title: "Image to Excel",
    description:
      "Run local OCR on photographed or scanned documents, edit the reconstructed grid, and export Excel, CSV and text.",
    icon: FileImage,
    accelerator: "Ctrl+3",
  },
  negative: {
    id: "negative",
    label: "Negative stock",
    title: "Negative stock",
    description:
      "Review negative-stock lines, confirm conservative bundle-break candidates and build reviewed adjustment workbooks.",
    icon: Boxes,
    accelerator: "Ctrl+4",
  },
  audit: {
    id: "audit",
    label: "Master audit",
    title: "Master sheet audit",
    description:
      "Audit the iTrade masterlist for negative stock, below-cost pricing, missing master data and duplicate barcodes.",
    icon: ClipboardCheck,
    accelerator: "Ctrl+5",
  },
  fixer: {
    id: "fixer",
    label: "Item fixer",
    title: "Item fixer",
    description:
      "Clear missing costs and prices, resolve negative stock, break outers into pieces, and merge duplicate barcodes and names.",
    icon: Wrench,
  },
  images: {
    id: "images",
    label: "Image fixer",
    title: "Image fixer",
    description:
      "Find the right pack shot for every item: search the web, look up the barcode, paste a link, clear a wrong image and export the image report.",
    icon: FileImage,
  },
  templates: {
    id: "templates",
    label: "Item templates",
    title: "Item templates",
    description:
      "Prepare item creation, activation and description-change requests in the existing approval formats.",
    icon: FileSpreadsheet,
    accelerator: "Ctrl+6",
  },
  layouts: {
    id: "layouts",
    label: "Custom layouts",
    title: "Custom layouts",
    description:
      "Scan uploaded Excel templates, save their field mapping, and fill them without losing workbook styling.",
    icon: Layers3,
    accelerator: "Ctrl+7",
  },
  repricer: {
    id: "repricer",
    label: "Repricer",
    title: "Repricer",
    description:
      "Set GP targets and competitor strategies for every category, simulate price points, and send price changes to approval.",
    icon: BadgePercent,
  },
  risk: {
    id: "risk",
    label: "Risk analyser",
    title: "Risk analyser",
    description:
      "Find pricing, inventory, expiry, purchasing and sales risks with evidence, money at stake and a corrective action.",
    icon: ShieldAlert,
  },
  orders: {
    id: "orders",
    label: "Order creator",
    title: "Order creator",
    description:
      "Plan replenishment from sales velocity, lead time, safety stock, open POs, MOQ and pack size, then submit a draft PO.",
    icon: ShoppingCart,
  },
  promotions: {
    id: "promotions",
    label: "Promotion hub",
    title: "Promotion hub",
    description:
      "Simulate percentage, fixed, bundle and buy-X-get-Y promotions on incremental gross profit, with stock checks.",
    icon: PartyPopper,
  },
  reports: {
    id: "reports",
    label: "Reports",
    title: "Reports",
    description:
      "Category valuation, margin bands, risk distribution, top stock value and governance counts, ready to export.",
    icon: BarChart3,
  },
  assistant: {
    id: "assistant",
    label: "AI workspace",
    title: "AI workspace",
    description:
      "Ask questions about margins, stock, expiry and suppliers. The assistant reads a snapshot of this workspace and never changes data.",
    icon: Sparkles,
  },
  labels: {
    id: "labels",
    label: "Label designer",
    title: "Label designer",
    description:
      "Build ZPL II label formats on a drag-and-drop canvas with barcodes and QR codes, then download .prn files for Zebra printers.",
    icon: Tag,
    accelerator: "Ctrl+8",
  },
  sheet: {
    id: "sheet",
    label: "A4 label sheet",
    title: "A4 label sheet",
    description:
      "Print six beautiful shelf labels on one A4 page. Upload product names, PLU numbers and prices from CSV or TXT, then print on any A4 printer.",
    icon: LayoutGrid,
  },
  studio: {
    id: "studio",
    label: "Label studio",
    title: "Label studio",
    description:
      "Build free-form shelf label templates: place text, boxes, lines and the logo, then save them and print them from the A4 label sheet.",
    icon: PenTool,
  },
  batch: {
    id: "batch",
    label: "Batch print",
    title: "Batch print",
    description:
      "Upload barcode, item name, selling price and SKU rows, merge them into a label template and print exact-size labels or a raw ZPL job.",
    icon: Printer,
    accelerator: "Ctrl+9",
  },
  approvals: {
    id: "approvals",
    label: "Approvals",
    title: "Approvals & audit",
    description:
      "Approve or reject price changes, merges, stock corrections, bundle breaks, purchase orders and promotions, and read the audit trail.",
    icon: Stamp,
  },
  governance: {
    id: "governance",
    label: "Administration",
    title: "Administration",
    description:
      "Set the role and approval rights, tune analysis thresholds, and back up, restore or clear the workspace.",
    icon: ShieldCheck,
  },
  archive: {
    id: "archive",
    label: "Archive & history",
    title: "Archive & history",
    description:
      "Browse saved analysis sessions, matching runs, snapshots, generated batches and reusable templates.",
    icon: Database,
  },
  settings: {
    id: "settings",
    label: "Settings",
    title: "Settings",
    description:
      "Manage store defaults, signatories, matching thresholds, retention windows and storage usage.",
    icon: Settings2,
    accelerator: "Ctrl+,",
  },
};

export const NAV: NavGroup[] = [
  { group: "Workspace", items: [MODULES.overview, MODULES.catalogue, MODULES.pdf, MODULES.image] },
  { group: "Inventory", items: [MODULES.negative, MODULES.audit, MODULES.fixer, MODULES.images, MODULES.templates, MODULES.layouts] },
  { group: "Intelligence", items: [MODULES.assistant, MODULES.repricer, MODULES.risk, MODULES.orders, MODULES.promotions, MODULES.reports] },
  { group: "Printing", items: [MODULES.labels, MODULES.batch, MODULES.sheet, MODULES.studio] },
  { group: "System", items: [MODULES.approvals, MODULES.governance, MODULES.archive, MODULES.settings] },
];

/** Flat order used by Alt+Arrow navigation. */
export const MODULE_ORDER: ModuleId[] = NAV.flatMap((group) => group.items.map((item) => item.id));

/** The single key that follows Ctrl for a module, derived from its accelerator. */
export function moduleShortcutKey(module: ModuleMeta): string | null {
  if (!module.accelerator) return null;
  return module.accelerator.slice(-1).toLowerCase();
}
