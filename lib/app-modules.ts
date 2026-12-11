import {
  Activity,
  ArrowLeftRight,
  BadgePercent,
  BarChart3,
  Boxes,
  FileWarning,
  ClipboardCheck,
  Database,
  FileImage,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Layers3,
  LayoutGrid,
  LayoutDashboard,
  Network,
  PackageCheck,
  PackageSearch,
  PartyPopper,
  Printer,
  ScanBarcode,
  Scale,
  ScrollText,
  Settings2,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  ShieldCheck,
  ShoppingCart,
  Stamp,
  Tag,
  Users,
  Building2,
  Banknote,
  Wrench,
  Warehouse,
  Landmark,
  IdCard,
  Factory,
  Coins,
  Handshake,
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
  | "approvals"
  | "governance"
  | "archive"
  | "database"
  | "settings"
  | "item-intel"
  | "movements"
  | "reconciliation"
  | "exceptions"
  | "quality"
  | "intel-reports"
  | "health"
  | "network"
  | "procurement"
  | "warehouse"
  | "finance"
  | "accounting"
  | "production"
  | "people"
  | "assets"
  | "crm"
  | "head-office"
  | "users";

export type ModuleMeta = {
  id: ModuleId;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** Menu accelerator label, e.g. "Ctrl+1". */
  accelerator?: string;
};

export type NavGroup = {
  group: string;
  items: ModuleMeta[];
  /** Icon and one-line purpose for the left rail. */
  icon: LucideIcon;
  blurb: string;
};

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
    label: "Labels",
    title: "Label studio & print",
    description:
      "Build one label design in the Studio tab, then print it in the Print tab: six labels on an A4 page by default, or another grid. Import product names, PLU numbers, prices and origins from CSV or TXT.",
    icon: LayoutGrid,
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
  database: {
    id: "database",
    label: "Database",
    title: "Database & sync",
    description:
      "Choose where the app keeps its records: cloud MongoDB, so every PC shares the same data, or offline on this PC.",
    icon: HardDrive,
  },
  "item-intel": {
    id: "item-intel",
    label: "Item intelligence",
    title: "Item intelligence",
    description:
      "Complete item profiles from Supabase: every barcode, the unit and conversion, branch prices, branch costs, stock per branch and data quality.",
    icon: ScanBarcode,
  },
  movements: {
    id: "movements",
    label: "Stock movements",
    title: "Inventory intelligence",
    description:
      "Stock movement history from iTrade transactions: GRN, sales, sales and purchase returns, adjustments, transfers and damages, in base units.",
    icon: ArrowLeftRight,
  },
  reconciliation: {
    id: "reconciliation",
    label: "Reconciliation",
    title: "Stock reconciliation",
    description:
      "Opening stock plus stock in minus stock out, compared with the actual closing snapshot, with the variance and the reason for every line.",
    icon: Scale,
  },
  exceptions: {
    id: "exceptions",
    label: "Exceptions",
    title: "Exception detection",
    description:
      "Negative stock, missing or duplicate transactions, missing item mappings, wrong unit conversions, unexplained variances and sales below cost.",
    icon: TriangleAlert,
  },
  quality: {
    id: "quality",
    label: "Data quality",
    title: "Data quality",
    description:
      "Missing master data, invalid barcodes, missing units, invalid prices, transactions without a reference and incomplete stock snapshots.",
    icon: FileWarning,
  },
  "intel-reports": {
    id: "intel-reports",
    label: "Stock reports",
    title: "Stock reports",
    description:
      "Daily and historical reconciliation, item discrepancies, branch comparisons, negative stock, cost anomalies and data quality, ready to export.",
    icon: ScrollText,
  },
  health: {
    id: "health",
    label: "System health",
    title: "System health",
    description:
      "Supabase sync, the last successful ingestion, data completeness, open findings and the last saved reconciliation.",
    icon: Activity,
  },
  network: {
    id: "network",
    label: "Node & sync",
    title: "Node & sync",
    description:
      "This outlet's own node: its identity, its peers, what each peer has acknowledged, what is still pending, and every refused or conflicting event.",
    icon: Network,
  },
  procurement: {
    id: "procurement",
    label: "Procurement",
    title: "Procurement",
    description:
      "Suppliers, purchase orders, goods receipts, supplier invoices and the three-way match between all three.",
    icon: PackageCheck,
  },
  finance: {
    id: "finance",
    label: "Finance",
    title: "Finance",
    description:
      "Supplier invoices, payments and a double-entry ledger built from every goods receipt, invoice and payment.",
    icon: Banknote,
  },
  warehouse: {
    id: "warehouse",
    label: "Warehouse",
    title: "Warehouse",
    description:
      "Bins, put-away from each goods receipt, physical stock counts and returns to the supplier, with the exact quantity that is placed and the variance that is counted.",
    icon: Warehouse,
  },
  accounting: {
    id: "accounting",
    label: "Accounting control",
    title: "Accounting control",
    description:
      "The chart of accounts that governs every posting, the balance of each account, and the month lock that stops a late entry.",
    icon: Landmark,
  },
  production: {
    id: "production",
    label: "Production",
    title: "Production",
    description:
      "Bills of materials, production orders, planned against produced quantity, and the component usage of each order.",
    icon: Factory,
  },
  people: {
    id: "people",
    label: "People",
    title: "People",
    description:
      "The staff record with job, branch, salary and hire date, plus the leave register with a decision and an overlap check.",
    icon: IdCard,
  },
  assets: {
    id: "assets",
    label: "Assets",
    title: "Assets",
    description:
      "Fixed assets at cost, straight-line monthly depreciation posted once per month to the ledger, and the book value that remains.",
    icon: Coins,
  },
  crm: {
    id: "crm",
    label: "Customers",
    title: "Customers & CRM",
    description:
      "Customer records and every contact note, call, visit, meeting or complaint, in the order it happened.",
    icon: Handshake,
  },
  "head-office": {
    id: "head-office",
    label: "Head office",
    title: "Head office console",
    description:
      "Choose an outlet and read only the documents that outlet replicated to this node, with freshness and conflicts.",
    icon: Building2,
  },
  users: {
    id: "users",
    label: "Users & access",
    title: "Users & access",
    description:
      "Local accounts for this node: sign in, choose a role, disable an account and see the last sign-in.",
    icon: Users,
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
  {
    group: "Workspace",
    icon: LayoutDashboard,
    blurb: "Start here, and bring documents in",
    items: [MODULES.overview, MODULES.catalogue, MODULES.pdf, MODULES.image],
  },
  {
    group: "Inventory",
    icon: Boxes,
    blurb: "Check, fix and prepare item data",
    items: [MODULES.negative, MODULES.audit, MODULES.fixer, MODULES.images, MODULES.templates, MODULES.layouts],
  },
  {
    group: "Intelligence",
    icon: Sparkles,
    blurb: "Prices, orders, promotions and reports",
    items: [MODULES.assistant, MODULES.repricer, MODULES.risk, MODULES.orders, MODULES.promotions, MODULES.reports],
  },
  {
    group: "Stock",
    icon: Scale,
    blurb: "Reconcile stock and find every error",
    items: [
      MODULES["item-intel"],
      MODULES.movements,
      MODULES.reconciliation,
      MODULES.exceptions,
      MODULES.quality,
      MODULES["intel-reports"],
      MODULES.health,
    ],
  },
  {
    group: "Operations",
    icon: Building2,
    blurb: "Buy, receive, pay and report to head office",
    items: [
      MODULES.procurement,
      MODULES.warehouse,
      MODULES.finance,
      MODULES.accounting,
      MODULES.production,
      MODULES.assets,
      MODULES.people,
      MODULES.crm,
      MODULES["head-office"],
      MODULES.users,
    ],
  },
  {
    group: "Printing",
    icon: Printer,
    blurb: "Design labels and send print jobs",
    items: [MODULES.labels, MODULES.batch, MODULES.sheet],
  },
  {
    group: "System",
    icon: ShieldCheck,
    blurb: "Approvals, records and app setup",
    items: [MODULES.approvals, MODULES.governance, MODULES.archive, MODULES.database, MODULES.network, MODULES.settings],
  },
];

/** Flat order used by Alt+Arrow navigation. */
export const MODULE_ORDER: ModuleId[] = NAV.flatMap((group) => group.items.map((item) => item.id));

/** The single key that follows Ctrl for a module, derived from its accelerator. */
export function moduleShortcutKey(module: ModuleMeta): string | null {
  if (!module.accelerator) return null;
  return module.accelerator.slice(-1).toLowerCase();
}
