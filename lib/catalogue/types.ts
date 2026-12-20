export type PackagingUnit = "PCS" | "INNER" | "OUTER" | "KG" | "BOX" | "PACK";

export type BarcodeRelation = {
  barcode: string;
  unit: PackagingUnit;
  conversionToBase: number;
};

export type Item = {
  id: string;
  itemNumber: string;
  barcode: string;
  extraBarcodes: BarcodeRelation[];
  name: string;
  brand: string;
  category: string;
  baseUnit: PackagingUnit;
  /** Pieces inside one outer carton. */
  conversionFactor: number;
  /** Single-piece stock. */
  stock: number;
  /** Unbroken outer cartons on hand. */
  outerStock: number;
  cost: number | null;
  wac: number | null;
  price: number | null;
  taxRate: number | null;
  isKvi: boolean;
  dailySales: number | null;
  sales7d: number | null;
  sales30d: number | null;
  sales90d: number | null;
  packSize: number;
  moq: number;
  openPoQty: number;
  supplierName: string;
  expiryDays: number | null;
  imageUrl: string;
  imageSource: string;
  imageConfidence: number | null;
  competitorPrices: Record<string, number>;
  /** Item master fields (from the master sheet engine). All are optional. */
  group?: string;
  supplierCode?: string;
  selling2?: number | null;
  lpPrice?: number | null;
  packing?: string;
  mrpTax?: number | null;
  netMrp?: number | null;
  mrp2Tax?: number | null;
  netMrp2?: number | null;
  itemClass?: string;
  mainItemName?: string;
  mainItemBarcode?: string;
  isPrefixItem?: boolean;
  isMainItem?: boolean;
  isBatch?: boolean;
  isNonStockItem?: boolean;
  isMainBundleItem?: boolean;
  isBundleItem?: boolean;
  excisePct?: number;
  allowSellingEdit?: boolean;
  allowCostEdit?: boolean;
  isHide?: boolean;
  isActive?: boolean;
};

export type RoundingRule = "none" | "0.25" | "0.50" | "0.95" | "0.99";

export type PricingStrategy = "margin" | "match_min" | "undercut" | "premium" | "hold";

export type CategoryPricingRule = {
  category: string;
  targetGpPct: number;
  minGpPct: number;
  maxGpPct: number;
  strategy: PricingStrategy;
  undercutPct: number;
  maxChangePct: number;
};

export type RiskCategory = "Pricing" | "Inventory" | "Expiry & Wastage" | "Purchasing" | "Sales";

export type RiskSeverity = "Critical" | "High" | "Medium";

export type RiskRecord = {
  id: string;
  item: Item;
  category: RiskCategory;
  type: string;
  severity: RiskSeverity;
  evidence: string;
  financialImpact: number | null;
  suggestedAction: string;
};

export type PromoType = "percent" | "fixed" | "buy_x_get_y" | "bundle";

export type UserRole =
  | "Administrator"
  | "Management"
  | "Pricing Manager"
  | "Purchasing Staff"
  | "Inventory Staff"
  | "Viewer";

export type ApprovalActionType =
  | "Selling Price Change"
  | "Product Merge"
  | "Item Deletion"
  | "Stock Correction"
  | "Bundle Break"
  | "Purchase Order"
  | "Promotion Activation";

export type ApprovalStatus = "Pending" | "Approved" | "Rejected";

export type ApprovalPayload =
  | { kind: "price_update"; updates: { id: string; newPrice: number }[] }
  | { kind: "merge"; keepId: string; removeId: string }
  | { kind: "delete_item"; itemId: string }
  | { kind: "bundle_break"; itemId: string; bundlesToBreak: number }
  | { kind: "stock_fix"; itemId: string; newStock: number }
  | {
      kind: "po_submit";
      supplier: string;
      totalUnits: number;
      totalCost: number;
      lines: { itemId: string; qty: number }[];
    }
  | { kind: "promo_activate"; campaignName: string; itemCount: number; itemIds: string[] };

export type ApprovalRequest = {
  id: string;
  actionType: ApprovalActionType;
  itemName: string;
  previousValue: string;
  newValue: string;
  reason: string;
  requestedBy: UserRole;
  timestamp: string;
  status: ApprovalStatus;
  payload: ApprovalPayload;
};

export type AuditEntry = {
  id: string;
  timestamp: string;
  module: string;
  userRole: UserRole;
  action: string;
  itemName: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  approvalStatus?: ApprovalStatus | "Direct";
};

export type CatalogueSettings = {
  lowMarginPct: number;
  expiryWarningDays: number;
  lowCoverDays: number;
  leadTimeDays: number;
  safetyDays: number;
  coverDays: number;
  requireImage: boolean;
};

export const DEFAULT_SETTINGS: CatalogueSettings = {
  lowMarginPct: 10,
  expiryWarningDays: 21,
  lowCoverDays: 7,
  leadTimeDays: 3,
  safetyDays: 2,
  coverDays: 7,
  requireImage: true,
};

export const CAN_APPROVE: Record<UserRole, boolean> = {
  Administrator: true,
  Management: true,
  "Pricing Manager": true,
  "Purchasing Staff": false,
  "Inventory Staff": false,
  Viewer: false,
};
