"use client";

import { useSyncExternalStore } from "react";

import { CAN_APPROVE, DEFAULT_SETTINGS } from "@/lib/catalogue/types";
import type {
  ApprovalPayload,
  ApprovalRequest,
  ApprovalStatus,
  AuditEntry,
  CatalogueSettings,
  CategoryPricingRule,
  Item,
  UserRole,
} from "@/lib/catalogue/types";

export type CatalogueStore = {
  items: Item[];
  rules: CategoryPricingRule[];
  approvals: ApprovalRequest[];
  audit: AuditEntry[];
  role: UserRole;
  settings: CatalogueSettings;
  importedAt: string | null;
  sourceName: string;
};

const EMPTY: CatalogueStore = {
  items: [],
  rules: [],
  approvals: [],
  audit: [],
  role: "Administrator",
  settings: DEFAULT_SETTINGS,
  importedAt: null,
  sourceName: "",
};

const STORAGE_KEY = "stk-adj.catalogue.v1";
const MAX_AUDIT = 600;

/** The item master saves here when a database is set. */
const API_URL = "/api/items";
const PUSH_DELAY_MS = 800;

export type CatalogueStorage = { mode: "local" | "cloud"; detail: string };

const LOCAL_ONLY: CatalogueStorage = { mode: "local", detail: "" };

let cloudState: CatalogueStorage = LOCAL_ONLY;
let dirty = false;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pushing = false;
let pushAgain = false;

let state: CatalogueStore = EMPTY;
let hydrated = false;
let loading = false;
let pulling = false;
let pullAgain = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setStorage(next: CatalogueStorage) {
  if (cloudState.mode === next.mode && cloudState.detail === next.detail) return;
  cloudState = next;
  emit();
}

function setLoading(next: boolean) {
  if (loading === next) return;
  loading = next;
  emit();
}

/** Reads the item master from the database, when one is connected. */
async function pullCloud() {
  if (pulling) {
    pullAgain = true;
    return;
  }
  pulling = true;
  setLoading(true);
  try {
    for (;;) {
      pullAgain = false;
      const response = await fetch(API_URL, { cache: "no-store" });
      if (!response.ok) break;
      const data = (await response.json()) as { database?: string; items?: Item[]; detail?: string };
      if (data.database !== "connected" || !Array.isArray(data.items)) {
        setStorage({ mode: "local", detail: data.detail ?? "" });
        break;
      }
      // First run with an empty database: keep the items already on this PC.
      if (data.items.length === 0 && state.items.length > 0) {
        setStorage({ mode: "cloud", detail: "Moved the items on this PC into the database." });
        schedulePush(0);
        break;
      }
      const changed = dirty;
      state = { ...state, items: data.items };
      setStorage({ mode: "cloud", detail: "" });
      emit();
      if (changed) schedulePush(0);
      // The data changed on the server while this request was open: read again.
      if (!pullAgain) break;
    }
  } catch {
    /* no service or no database: the copy on this PC is all there is */
  } finally {
    pulling = false;
    setLoading(false);
    if (pullAgain) void pullCloud();
  }
}

/** Reads the item master from the database again (after an import or a sync). */
export function refreshCatalogue(): Promise<void> {
  return pullCloud();
}

export function useCatalogueLoading(): boolean {
  return useSyncExternalStore(subscribeCatalogue, () => loading, () => false);
}

function schedulePush(delay = PUSH_DELAY_MS) {
  dirty = true;
  if (cloudState.mode !== "cloud") return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    void pushItems();
  }, delay);
}

async function pushItems() {
  if (cloudState.mode !== "cloud") return;
  if (pushing) {
    pushAgain = true;
    return;
  }
  pushing = true;
  try {
    const response = await fetch(API_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: state.items }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    dirty = false;
  } catch {
    setStorage({ mode: "local", detail: "The database did not answer. This copy stays on this PC." });
  } finally {
    pushing = false;
    if (pushAgain) {
      pushAgain = false;
      void pushItems();
    }
  }
}

function persist() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, audit: state.audit.slice(0, 40) }));
    } catch {
      /* the dataset is too large for browser storage; it stays in memory */
    }
  }
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<CatalogueStore>;
      state = { ...EMPTY, ...saved, settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) } };
      emit();
    }
  } catch {
    /* start from an empty workspace */
  }
  // The database wins when it has items. This is async, so the local copy
  // shows first and the database copy replaces it when it arrives.
  void pullCloud();
  // The database can change without this tab (another window or a sync).
  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => void refreshCatalogue());
  }
}

export function subscribeCatalogue(listener: () => void): () => void {
  listeners.add(listener);
  if (!hydrated) queueMicrotask(hydrate);
  return () => {
    listeners.delete(listener);
  };
}

export function getCatalogueState(): CatalogueStore {
  return state;
}

export function useCatalogueStore(): CatalogueStore {
  return useSyncExternalStore(subscribeCatalogue, getCatalogueState, () => EMPTY);
}

export function getCatalogueStorage(): CatalogueStorage {
  return cloudState;
}

/** Tells a screen whether the item master saves to a database or to this PC. */
export function useCatalogueStorage(): CatalogueStorage {
  return useSyncExternalStore(subscribeCatalogue, getCatalogueStorage, () => LOCAL_ONLY);
}

function update(patch: Partial<CatalogueStore>) {
  state = { ...state, ...patch };
  emit();
  persist();
  // Only a change to the items needs a write to the database.
  if (patch.items) schedulePush();
}

function auditEntry(
  module: string,
  action: string,
  itemName: string,
  role: UserRole,
  extra: Partial<AuditEntry> = {},
): AuditEntry {
  return {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    module,
    userRole: role,
    action,
    itemName,
    ...extra,
  };
}

function keepAudit(entries: AuditEntry[]): AuditEntry[] {
  return entries.slice(0, MAX_AUDIT);
}

export function importItems(items: Item[], sourceName: string, mode: "replace" | "merge") {
  let next = items;
  if (mode === "merge" && state.items.length > 0) {
    const index = new Map(state.items.map((item) => [item.barcode || item.id, item]));
    for (const item of items) index.set(item.barcode || item.id, item);
    next = Array.from(index.values());
  }
  update({
    items: next,
    importedAt: new Date().toISOString(),
    sourceName,
    audit: keepAudit([
      auditEntry(
        "Item Master",
        mode === "merge" ? "Imported and merged the masterlist" : "Imported the masterlist",
        `${items.length} rows`,
        state.role,
        { reason: sourceName },
      ),
      ...state.audit,
    ]),
  });
}

export function updateItem(id: string, patch: Partial<Item>, reason?: string) {
  const current = state.items.find((item) => item.id === id);
  if (!current) return;
  const changed = Object.keys(patch).filter(
    (key) => (current as unknown as Record<string, unknown>)[key] !== (patch as Record<string, unknown>)[key],
  );
  const next = state.items.map((item) => (item.id === id ? { ...item, ...patch } : item));
  const detail = changed.map((key) => `${key}: ${String((current as unknown as Record<string, unknown>)[key] ?? "—")} → ${String((patch as Record<string, unknown>)[key] ?? "—")}`);
  update({
    items: next,
    audit: reason
      ? keepAudit([
          auditEntry("Item Master", "Edited item", current.name, state.role, {
            previousValue: detail.length > 0 ? detail.join(", ") : undefined,
            reason,
            approvalStatus: "Direct",
          }),
          ...state.audit,
        ])
      : state.audit,
  });
}

export function bulkUpdate(updates: { id: string; patch: Partial<Item> }[], reason: string) {
  if (updates.length === 0) return;
  const map = new Map(updates.map((entry) => [entry.id, entry.patch]));
  const items = state.items.map((item) => (map.has(item.id) ? { ...item, ...map.get(item.id) } : item));
  update({
    items,
    audit: keepAudit([
      auditEntry("Item Master", `Bulk edit · ${reason}`, `${updates.length} items`, state.role, {
        approvalStatus: "Direct",
      }),
      ...state.audit,
    ]),
  });
}

export function addItem(item: Item) {
  update({
    items: [item, ...state.items],
    audit: keepAudit([auditEntry("Item Master", "Added item", item.name, state.role), ...state.audit]),
  });
}

export function removeItem(id: string) {
  const current = state.items.find((item) => item.id === id);
  if (!current) return;
  update({
    items: state.items.filter((item) => item.id !== id),
    audit: keepAudit([auditEntry("Item Master", "Deleted item", current.name, state.role), ...state.audit]),
  });
}

export function setRole(role: UserRole) {
  update({ role });
}

export function setSettings(patch: Partial<CatalogueSettings>) {
  update({ settings: { ...state.settings, ...patch } });
}

export function setRules(rules: CategoryPricingRule[]) {
  update({ rules });
}

export function clearCatalogue() {
  update({ items: [], approvals: [], audit: [], importedAt: null, sourceName: "" });
}

export function requestApproval(input: Omit<ApprovalRequest, "id" | "timestamp" | "status">): string {
  const request: ApprovalRequest = {
    ...input,
    id: `apr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    status: "Pending",
  };
  update({
    approvals: [request, ...state.approvals],
    audit: keepAudit([
      auditEntry("Approvals", `Requested ${request.actionType}`, request.itemName, state.role, {
        previousValue: request.previousValue,
        newValue: request.newValue,
        reason: request.reason,
        approvalStatus: "Pending",
      }),
      ...state.audit,
    ]),
  });
  return request.id;
}

function applyPayload(
  items: Item[],
  payload: ApprovalPayload,
  request: ApprovalRequest,
  role: UserRole,
): { items: Item[]; entries: AuditEntry[] } {
  const entries: AuditEntry[] = [];
  let next = items;

  switch (payload.kind) {
    case "price_update": {
      const prices = new Map(payload.updates.map((entry) => [entry.id, entry.newPrice]));
      next = items.map((item) =>
        prices.has(item.id) ? { ...item, price: prices.get(item.id) as number } : item,
      );
      entries.push(
        auditEntry("Approvals", "Applied selling price change", `${payload.updates.length} items`, role, {
          previousValue: request.previousValue,
          newValue: request.newValue,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    }
    case "merge": {
      const keeper = items.find((item) => item.id === payload.keepId);
      const removed = items.find((item) => item.id === payload.removeId);
      if (!keeper || !removed) break;
      next = items
        .filter((item) => item.id !== payload.removeId)
        .map((item) =>
          item.id === payload.keepId
            ? {
                ...item,
                stock: item.stock + removed.stock,
                outerStock: item.outerStock + removed.outerStock,
                extraBarcodes: [
                  ...item.extraBarcodes,
                  ...(removed.barcode && removed.barcode !== item.barcode
                    ? [{ barcode: removed.barcode, unit: "PCS" as const, conversionToBase: 1 }]
                    : []),
                  ...removed.extraBarcodes,
                ],
                imageUrl: item.imageUrl || removed.imageUrl,
                imageSource: item.imageSource || removed.imageSource,
                competitorPrices: { ...removed.competitorPrices, ...item.competitorPrices },
              }
            : item,
        );
      entries.push(
        auditEntry("Approvals", "Merged duplicate product", keeper.name, role, {
          previousValue: removed.name,
          newValue: keeper.name,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    }
    case "delete_item": {
      const target = items.find((item) => item.id === payload.itemId);
      next = items.filter((item) => item.id !== payload.itemId);
      entries.push(
        auditEntry("Approvals", "Approved item deletion", target?.name ?? request.itemName, role, {
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    }
    case "bundle_break": {
      next = items.map((item) =>
        item.id === payload.itemId
          ? {
              ...item,
              stock: item.stock + payload.bundlesToBreak * Math.max(1, item.conversionFactor),
              outerStock: Math.max(0, item.outerStock - payload.bundlesToBreak),
            }
          : item,
      );
      entries.push(
        auditEntry("Approvals", "Broke outer stock into pieces", request.itemName, role, {
          previousValue: request.previousValue,
          newValue: request.newValue,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    }
    case "stock_fix": {
      next = items.map((item) => (item.id === payload.itemId ? { ...item, stock: payload.newStock } : item));
      entries.push(
        auditEntry("Approvals", "Applied stock correction", request.itemName, role, {
          previousValue: request.previousValue,
          newValue: request.newValue,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    }
    case "po_submit":
      entries.push(
        auditEntry("Approvals", "Approved purchase order", payload.supplier, role, {
          previousValue: `${payload.lines.length} lines`,
          newValue: `${payload.totalUnits} units · ${payload.totalCost.toFixed(2)}`,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
    case "promo_activate":
      entries.push(
        auditEntry("Approvals", "Activated promotion", payload.campaignName, role, {
          newValue: `${payload.itemCount} items`,
          reason: request.reason,
          approvalStatus: "Approved",
        }),
      );
      break;
  }

  return { items: next, entries };
}

export function decideApproval(id: string, decision: ApprovalStatus, role: UserRole = state.role): boolean {
  if (!CAN_APPROVE[role]) return false;
  const request = state.approvals.find((entry) => entry.id === id);
  if (!request || request.status !== "Pending") return false;

  let items = state.items;
  let entries: AuditEntry[] = [];

  if (decision === "Approved") {
    const applied = applyPayload(state.items, request.payload, request, role);
    items = applied.items;
    entries = applied.entries;
  } else {
    entries = [
      auditEntry("Approvals", `Rejected ${request.actionType}`, request.itemName, role, {
        previousValue: request.previousValue,
        newValue: request.newValue,
        reason: request.reason,
        approvalStatus: "Rejected",
      }),
    ];
  }

  update({
    items,
    approvals: state.approvals.map((entry) => (entry.id === id ? { ...entry, status: decision } : entry)),
    audit: keepAudit([...entries, ...state.audit]),
  });
  return true;
}

export function exportSnapshot(): string {
  return JSON.stringify(state, null, 2);
}

export function restoreSnapshot(text: string): boolean {
  try {
    const saved = JSON.parse(text) as Partial<CatalogueStore>;
    if (!Array.isArray(saved.items)) return false;
    update({ ...saved, settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) } });
    return true;
  } catch {
    return false;
  }
}
