"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronRight as ChevronClosed,
  ImageOff,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BusyButton,
  EmptyState,
  Field,
  FileDrop,
  Notice,
  SectionCard,
} from "@/components/ui-kit";
import { errorMessage, formatNumber, getJson, sendForm, sendJson } from "@/lib/api";
import { refreshCatalogue } from "@/lib/catalogue/store";
import { cn } from "@/lib/utils";

// ---------- types ----------

type Row = Record<string, unknown>;
type Form = Record<string, string>;

type Totals = {
  barcodes: number;
  items: number;
  multi_items: number;
  child_barcodes: number;
  negative: number;
  no_price: number;
  inactive: number;
};

type TreeRow = { category: string; grp: string; brand: string; barcodes: number; items: number };

type TreeResponse = { ok: boolean; totals: Totals; tree: TreeRow[] };

type ListResponse = {
  ok: boolean;
  total: number;
  page: number;
  size: number;
  pages: number;
  rows: Row[];
};

type DetailResponse = {
  ok: boolean;
  detail?: string;
  main: Row | null;
  children: Row[];
  focus: string;
};

type ImportResponse = {
  ok: boolean;
  mode: string;
  rows: number;
  items: number;
  single_items: number;
  multi_items: number;
  child_barcodes: number;
  warnings: string[];
  warning_count: number;
  extra_columns: string[];
  missing_headers: string[];
  queued?: string;
};

type SyncStatus = {
  enabled: boolean;
  cloud: string;
  cloud_detail: string;
  pending: number;
  failed: number;
  last_sync: string | null;
  last_error: string;
};

type SyncRun = { ok: boolean; detail: string; pushed?: number; pulled?: number };

// ---------- headers and helpers ----------

const HEADERS = [
  "Item Barcode", "Item Name", "Item No", "Unit", "CF", "Stock", "Stock Multi", "Cost", "Selling",
  "Category", "Group", "Brand", "Margin%", "Markup%", "Pack Qty", "LP Price", "Tax", "TaxPer",
  "IsNonStockItem", "IsMainBundleItem", "IsBundleItem", "Packing", "MRP Tax", "Net MRP", "MRP2 Tax",
  "Class", "Supplier Code", "Supplier", "Selling2", "Sales (Inc VAT)", "MainItemName",
  "MainItemBarcode", "IsPrefixItem", "IsMainItem", "Is Batch", "Excise%", "Allow Selling Edit",
  "Allow Cost Edit", "Net MRP2", "IsHide", "WAC", "Is Active", "Cost Inc.Vat",
];

const DEFAULTS: Form = {
  "Item Barcode": "",
  "Item Name": "",
  "Item No": "",
  Unit: "PCS",
  CF: "1",
  Stock: "0",
  "Stock Multi": "0",
  Cost: "",
  Selling: "",
  Category: "",
  Group: "",
  Brand: "",
  "Margin%": "",
  "Markup%": "",
  "Pack Qty": "1",
  "LP Price": "",
  Tax: "",
  TaxPer: "0",
  IsNonStockItem: "false",
  IsMainBundleItem: "false",
  IsBundleItem: "false",
  Packing: "",
  "MRP Tax": "",
  "Net MRP": "",
  "MRP2 Tax": "",
  Class: "",
  "Supplier Code": "",
  Supplier: "",
  Selling2: "",
  "Sales (Inc VAT)": "",
  MainItemName: "",
  MainItemBarcode: "",
  IsPrefixItem: "false",
  IsMainItem: "false",
  "Is Batch": "false",
  "Excise%": "0",
  "Allow Selling Edit": "true",
  "Allow Cost Edit": "true",
  "Net MRP2": "",
  IsHide: "false",
  WAC: "",
  "Is Active": "true",
  "Cost Inc.Vat": "",
};

function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function toForm(row: Row): Form {
  const out: Form = {};
  for (const header of HEADERS) out[header] = toText(row[header]);
  return out;
}

function toNumber(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function liveDerived(form: Form) {
  const cost = toNumber(form.Cost);
  const selling = toNumber(form.Selling);
  const taxPer = toNumber(form.TaxPer) ?? 0;
  const rate = taxPer / 100;
  const tax = selling !== null ? round4(selling * rate) : null;
  const margin = cost !== null && selling !== null && selling !== 0 ? round4(((selling - cost) / selling) * 100) : null;
  const markup = cost !== null && selling !== null && cost !== 0 ? round4(((selling - cost) / cost) * 100) : null;
  const salesInc = selling !== null && tax !== null ? round4(selling + tax) : null;
  const costInc = cost !== null ? round4(cost * (1 + rate)) : null;
  const profit = cost !== null && selling !== null ? round4(selling - cost) : null;
  return { tax, margin, markup, salesInc, costInc, profit };
}

function show(value: number | null, digits = 2): string {
  return value === null ? "—" : formatNumber(value, digits);
}

function cell(row: Row, key: string): string {
  return toText(row[key]);
}

function rowNumber(row: Row, key: string): number | null {
  return toNumber(cell(row, key));
}

function metrics(row: Row) {
  const cost = rowNumber(row, "Cost");
  const selling = rowNumber(row, "Selling");
  const taxPer = rowNumber(row, "TaxPer") ?? 0;
  const rate = taxPer / 100;
  const tax = rowNumber(row, "Tax") ?? (selling !== null ? round4(selling * rate) : null);
  const salesInc =
    rowNumber(row, "Sales (Inc VAT)") ?? (selling !== null && tax !== null ? round4(selling + tax) : null);
  const margin =
    rowNumber(row, "Margin%") ??
    (cost !== null && selling !== null && selling !== 0 ? round4(((selling - cost) / selling) * 100) : null);
  const profit = cost !== null && selling !== null ? round4(selling - cost) : null;
  return { cost, selling, lp: rowNumber(row, "LP Price"), tax, taxPer, salesInc, margin, profit, stock: rowNumber(row, "Stock") };
}

function formatDate(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const VIEWS: { value: string; label: string }[] = [
  { value: "all", label: "All items" },
  { value: "multi", label: "Multi-barcode" },
  { value: "single", label: "Single barcode" },
  { value: "negative", label: "Negative stock" },
  { value: "no_cost", label: "No cost" },
  { value: "no_price", label: "No selling price" },
  { value: "inactive", label: "Inactive" },
  { value: "no_barcode", label: "Generated barcode" },
];

const CLOUD_LABEL: Record<string, string> = {
  connected: "Synced with Supabase",
  unavailable: "Supabase offline",
  disabled: "Sync off",
  pending: "Sync pending",
  not_set: "Sync not set",
};

// ---------- small inputs ----------

function CheckField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="truncate">{label}</span>
    </label>
  );
}

function DerivedBox({ label, value, tone }: { label: string; value: string; tone?: "warn" | "ok" }) {
  return (
    <div className="rounded-md border border-border bg-muted/40 px-3 py-2">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          "text-sm font-semibold tabular-nums",
          tone === "warn" && "text-destructive",
          tone === "ok" && "text-success",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function Panel({
  title,
  children,
  className,
  action,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-md border border-border bg-card", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5 py-1.5">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</span>
        {action}
      </div>
      <div className="p-2.5">{children}</div>
    </section>
  );
}

// ---------- row editor (child barcode or new item) ----------

function RowDialog({
  initial,
  originalBarcode,
  heading,
  description,
  onClose,
  onSaved,
}: {
  initial: Form;
  originalBarcode: string;
  heading: string;
  description?: string;
  onClose: () => void;
  onSaved: (barcode: string) => void;
}) {
  const [form, setForm] = useState<Form>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const derived = liveDerived(form);
  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function save() {
    setBusy(true);
    setError("");
    try {
      await sendJson<DetailResponse>("/api/master/item", { row: form, originalBarcode });
      onSaved(form["Item Barcode"]);
    } catch (caught) {
      setError(errorMessage(caught, "Could not save this row."));
      setBusy(false);
    }
  }

  const text = (key: string, label: string, hint?: string, mono = false) => (
    <Field label={label} hint={hint}>
      <Input
        value={form[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        className={mono ? "font-mono" : undefined}
      />
    </Field>
  );
  const number = (key: string, label?: string) => (
    <Field label={label ?? key}>
      <Input
        inputMode="decimal"
        value={form[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        className="tabular-nums"
      />
    </Field>
  );
  const check = (key: string, label: string) => (
    <CheckField label={label} checked={form[key] === "true"} onChange={(value) => set(key, value ? "true" : "false")} />
  );

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>

        {error ? <Notice tone="error" title="Not saved">{error}</Notice> : null}

        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Primary details</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {text("Item Barcode", "Item Barcode", "Unique. Change it here to rename the barcode.", true)}
              {text("Item Name", "Item Name")}
              {text("Item No", "Item No")}
              {text("Brand", "Brand")}
              {text("Category", "Category")}
              {text("Group", "Group")}
              {text("Unit", "Base unit")}
              {number("CF", "CF (base units per this unit)")}
              {number("Pack Qty", "Pack Qty")}
              {text("Packing", "Packing")}
              {text("Supplier Code", "Supplier code")}
              {text("Supplier", "Supplier")}
              {text("MainItemBarcode", "Main barcode", "Empty for a single item. To join a multi-barcode item, type its main barcode.", true)}
              {text("MainItemName", "Main item name")}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Pricing</p>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {number("Cost", "Cost")}
              {number("Selling", "Selling")}
              {number("Selling2", "Selling 2")}
              {number("TaxPer", "Tax %")}
              {number("LP Price", "LP Price")}
              {number("WAC", "WAC")}
              {number("MRP Tax", "MRP Tax")}
              {number("Net MRP", "Net MRP")}
              {number("MRP2 Tax", "MRP2 Tax")}
              {number("Net MRP2", "Net MRP2")}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              These values are always calculated from Cost, Selling and Tax %:
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
              <DerivedBox label="Margin %" value={show(derived.margin)} tone={derived.margin !== null && derived.margin < 0 ? "warn" : undefined} />
              <DerivedBox label="Markup %" value={show(derived.markup)} />
              <DerivedBox label="Tax" value={show(derived.tax)} />
              <DerivedBox label="Sales (Inc VAT)" value={show(derived.salesInc)} />
              <DerivedBox label="Cost Inc. VAT" value={show(derived.costInc)} />
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Stock and flags</p>
            <div className="mb-3 grid gap-3 sm:grid-cols-4">
              {number("Stock", "Stock")}
              {number("Stock Multi", "Stock (outer)")}
              {text("Class", "Class")}
              {number("Excise%", "Excise %")}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {check("Is Active", "Is active")}
              {check("IsHide", "Hide in POS")}
              {check("IsNonStockItem", "Non-stock item")}
              {check("Is Batch", "Batch item")}
              {check("IsPrefixItem", "Prefix item")}
              {check("IsMainBundleItem", "Main bundle item")}
              {check("IsBundleItem", "Bundle item")}
              {check("Allow Selling Edit", "Allow selling edit")}
              {check("Allow Cost Edit", "Allow cost edit")}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {originalBarcode ? `Editing ${originalBarcode}` : "New row"}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <BusyButton type="button" busy={busy} onClick={save} disabled={!form["Item Barcode"].trim() || !form["Item Name"].trim()}>
              <Check className="size-4" /> Save row
            </BusyButton>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- item detail (image 4 / image 6) ----------

type DetailNav = { first?: string; prev?: string; next?: string; last?: string };

function ItemDetailDialog({
  barcode,
  nav,
  onClose,
  onChanged,
  onAdd,
  onSearch,
}: {
  barcode: string;
  nav: DetailNav;
  onClose: () => void;
  onChanged: () => void;
  onAdd: () => void;
  onSearch: () => void;
}) {
  const [target, setTarget] = useState(barcode);
  const [main, setMain] = useState<Row | null>(null);
  const [children, setChildren] = useState<Row[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [originalBarcode, setOriginalBarcode] = useState(barcode);
  const [focusBarcode, setFocusBarcode] = useState(barcode);
  const [tab, setTab] = useState("general");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [childDialog, setChildDialog] = useState<{ initial: Form; original: string; heading: string; description?: string } | null>(null);

  const applyRow = useCallback((row: Row) => {
    setForm(toForm(row));
    setFocusBarcode(cell(row, "Item Barcode"));
    setOriginalBarcode(cell(row, "Item Barcode"));
  }, []);

  const apply = useCallback(
    (detail: DetailResponse, wanted: string) => {
      if (!detail.ok || !detail.main) {
        setError(detail.detail || "Item not found.");
        setMain(null);
        return;
      }
      const kids = detail.children ?? [];
      setMain(detail.main);
      setChildren(kids);
      const all = [detail.main, ...kids];
      const hit =
        all.find((row) => cell(row, "Item Barcode") === wanted) ??
        all.find((row) => cell(row, "Item Barcode") === detail.focus) ??
        detail.main;
      applyRow(hit);
    },
    [applyRow],
  );

  const load = useCallback(
    async (wanted: string) => {
      setLoading(true);
      setError("");
      try {
        const detail = await getJson<DetailResponse>(`/api/master/item?barcode=${encodeURIComponent(wanted)}`);
        apply(detail, wanted);
      } catch (caught) {
        setError(errorMessage(caught, "Could not load this item."));
      } finally {
        setLoading(false);
      }
    },
    [apply],
  );

  useEffect(() => {
    void load(target);
  }, [load, target]);

  const derived = useMemo(() => (form ? liveDerived(form) : null), [form]);
  const set = (key: string, value: string) => setForm((current) => (current ? { ...current, [key]: value } : current));

  async function save() {
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      const detail = await sendJson<DetailResponse>("/api/master/item", { row: form, originalBarcode });
      apply(detail, form["Item Barcode"]);
      onChanged();
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the item."));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive() {
    if (!form) return;
    const next: Form = { ...form, "Is Active": form["Is Active"] === "false" ? "true" : "false" };
    setBusy(true);
    setError("");
    try {
      const detail = await sendJson<DetailResponse>("/api/master/item", { row: next, originalBarcode });
      apply(detail, next["Item Barcode"]);
      onChanged();
    } catch (caught) {
      setError(errorMessage(caught, "Could not change the active flag."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(bc: string) {
    const mainBarcode = main ? cell(main, "Item Barcode") : "";
    const isMain = bc === mainBarcode;
    const message = isMain
      ? `Delete main barcode ${bc}? Its ${children.length} other barcode(s) stay in the file as single items.`
      : `Delete barcode ${bc} from this item?`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setError("");
    try {
      await sendJson(`/api/master/item/${encodeURIComponent(bc)}`, undefined, "DELETE");
      onChanged();
      if (isMain) {
        onClose();
        return;
      }
      await load(mainBarcode);
    } catch (caught) {
      setError(errorMessage(caught, "Could not delete the row."));
    } finally {
      setBusy(false);
    }
  }

  // Ctrl+E saves, F9 adds a new item. (F3 is handled by the workspace.)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F3") {
        event.preventDefault();
        onSearch();
      } else if (event.key === "F9") {
        event.preventDefault();
        onAdd();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const field = (key: string, label: string, opts?: { mono?: boolean; numeric?: boolean }) => (
    <label className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-2 text-xs">
      <span className="truncate text-muted-foreground" title={label}>
        {label}
      </span>
      <Input
        value={form?.[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        inputMode={opts?.numeric ? "decimal" : undefined}
        className={cn("h-7 px-2 text-xs", opts?.mono && "font-mono", opts?.numeric && "text-right tabular-nums")}
      />
    </label>
  );
  const text = (key: string, label: string, mono = false) => field(key, label, { mono });
  const number = (key: string, label: string) => field(key, label, { numeric: true });
  const check = (key: string, label: string) => (
    <CheckField
      label={label}
      checked={form?.[key] === "true"}
      onChange={(value) => set(key, value ? "true" : "false")}
    />
  );

  const chips = useMemo(() => {
    if (!main) return [] as { row: Row; isMain: boolean }[];
    return [{ row: main, isMain: true }, ...children.map((row) => ({ row, isMain: false }))];
  }, [main, children]);

  const mainBarcode = main ? cell(main, "Item Barcode") : "";
  const isChildView = main !== null && focusBarcode !== "" && focusBarcode !== mainBarcode;
  const isMulti = chips.length > 1;
  const inactive = main !== null && cell(main, "Is Active") === "false";
  const path = main
    ? [cell(main, "Category") || "No category", cell(main, "Group") || "No group", cell(main, "Brand") || "No brand", cell(main, "Item Name") || "—"]
    : [];

  const navButton = (label: string, to: string | undefined, icon: React.ReactNode) => (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="size-7"
      aria-label={label}
      title={label}
      disabled={!to || busy}
      onClick={() => to && setTarget(to)}
    >
      {icon}
    </Button>
  );

  return (
    <>
      <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
        <DialogContent className="flex h-[94vh] max-w-[1180px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1180px]">
          <DialogHeader className="flex flex-row items-center justify-between gap-3 border-b border-border px-4 py-2 text-left">
            <div className="flex min-w-0 items-center gap-2">
              <DialogTitle className="flex items-center gap-2 text-sm">
                <span className="grid size-6 place-items-center rounded bg-foreground text-[10px] font-semibold text-background">
                  SA
                </span>
                Item Master
              </DialogTitle>
              {isChildView ? (
                <Badge variant="secondary">Child barcode of {cell(main ?? {}, "MainItemBarcode") || mainBarcode}</Badge>
              ) : isMulti ? (
                <Badge variant="secondary">Multi · {chips.length} barcodes</Badge>
              ) : main ? (
                <Badge variant="outline">Single barcode</Badge>
              ) : null}
              {inactive ? <Badge variant="destructive">Inactive</Badge> : null}
            </div>
            <DialogDescription className="truncate text-xs">
              {isChildView ? `Viewing barcode ${focusBarcode} of main ${mainBarcode}` : main ? `Barcode ${focusBarcode}` : "Loading item…"}
            </DialogDescription>
          </DialogHeader>

          {error ? (
            <div className="px-4 pt-3">
              <Notice tone="error" title="Problem">{error}</Notice>
            </div>
          ) : null}

          {loading || !form || !main ? (
            <div className="flex-1 py-10 text-center text-sm text-muted-foreground">Loading item…</div>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
                {/* Stock strip: one chip per barcode (image 6) */}
                <div className="flex flex-wrap items-stretch gap-1 border-b border-border pb-2">
                  <span className="self-center pr-1 text-[11px] font-semibold text-muted-foreground uppercase">Stock</span>
                  {chips.map(({ row: chipRow, isMain }) => {
                    const code = cell(chipRow, "Item Barcode");
                    const stock = rowNumber(chipRow, "Stock");
                    const active = code === focusBarcode;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => applyRow(chipRow)}
                        title={isMain ? `${code} (main barcode)` : code}
                        className={cn(
                          "rounded-sm border px-2 py-1 text-left text-[11px] leading-tight tabular-nums transition-colors",
                          active
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-muted/30 text-muted-foreground hover:bg-muted",
                        )}
                      >
                        <span className="block font-semibold">
                          {cell(chipRow, "Unit") || "PCS"} ({cell(chipRow, "CF") || "1"})
                        </span>
                        <span className={cn("block", stock !== null && stock < 0 && "font-semibold text-destructive")}>
                          {show(stock, 2)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Path (image 6) */}
                <p className="truncate text-xs font-semibold tracking-wide text-primary uppercase" title={path.join(" > ")}>
                  {path.join(" > ")}
                </p>

                {/* Item code + F3 */}
                <div className="flex flex-wrap items-end gap-2">
                  <label className="w-52 text-xs">
                    <span className="mb-1 block text-muted-foreground">Itemcode</span>
                    <Input
                      value={form["Item Barcode"]}
                      onChange={(event) => set("Item Barcode", event.target.value)}
                      className="h-8 font-mono text-xs"
                    />
                  </label>
                  <Button type="button" size="sm" variant="outline" className="h-8" onClick={onSearch}>
                    <Search className="size-3.5" /> F3 Search
                  </Button>
                </div>

                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
                  <div className="min-w-0 space-y-3">
                    <Panel title="Primary Details">
                      <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">
                        {text("Item Name", "Item Name")}
                        {text("Item No", "Item No")}
                        {text("Unit", "Base Unit")}
                        {number("CF", "CF")}
                        {text("Brand", "Brand")}
                        {text("Category", "Category")}
                        {text("Group", "Group")}
                        {text("Packing", "Packing")}
                        {text("Supplier", "Supplier")}
                        {text("Supplier Code", "Supplier Code")}
                        {number("TaxPer", "Tax %")}
                        {text("MainItemBarcode", "Main Barcode", true)}
                        {text("MainItemName", "Main Item Name")}
                      </div>
                    </Panel>

                    <Tabs value={tab} onValueChange={setTab}>
                      <TabsList className="w-full justify-start" variant="line">
                        <TabsTrigger value="general">General</TabsTrigger>
                        <TabsTrigger value="codes">Multiple Itemcodes ({chips.length})</TabsTrigger>
                        <TabsTrigger value="flags">Stock &amp; Flags</TabsTrigger>
                      </TabsList>

                      <TabsContent value="general" className="pt-2">
                        <div className="grid gap-2 lg:grid-cols-3">
                          <Panel title="General">
                            <div className="space-y-1.5">
                              {number("Cost", "Cost Price")}
                              {number("WAC", "Last Cost (WAC)")}
                              {number("Selling", "Selling Price")}
                              {number("Selling2", "Selling Price 2")}
                              {number("LP Price", "LP Price")}
                              {number("Excise%", "Excise %")}
                            </div>
                          </Panel>
                          <Panel title="Sales / Margin">
                            <div className="grid grid-cols-2 gap-1.5">
                              <DerivedBox label="Profit" value={show(derived?.profit ?? null)} tone={derived?.profit !== null && derived?.profit !== undefined && derived.profit < 0 ? "warn" : undefined} />
                              <DerivedBox label="Margin %" value={show(derived?.margin ?? null)} tone={derived?.margin !== null && derived?.margin !== undefined && derived.margin < 0 ? "warn" : undefined} />
                              <DerivedBox label="Markup %" value={show(derived?.markup ?? null)} />
                              <DerivedBox label="Tax" value={show(derived?.tax ?? null)} />
                              <DerivedBox label="Sales (Inc VAT)" value={show(derived?.salesInc ?? null)} />
                              <DerivedBox label="Cost Inc. VAT" value={show(derived?.costInc ?? null)} />
                            </div>
                            <div className="mt-1.5 space-y-1.5">
                              {number("MRP Tax", "MRP Tax")}
                              {number("Net MRP", "Net MRP")}
                              {number("MRP2 Tax", "MRP2 Tax")}
                              {number("Net MRP2", "Net MRP2")}
                            </div>
                          </Panel>
                          <Panel title="Log Details">
                            <dl className="space-y-1.5 text-xs">
                              <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-2">
                                <dt className="text-muted-foreground">Date Created</dt>
                                <dd className="tabular-nums">{formatDate(main.created_at)}</dd>
                              </div>
                              <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-2">
                                <dt className="text-muted-foreground">Date Modified</dt>
                                <dd className="tabular-nums">{formatDate(main.updated_at)}</dd>
                              </div>
                              <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-2">
                                <dt className="text-muted-foreground">Class</dt>
                                <dd>{form.Class || "—"}</dd>
                              </div>
                            </dl>
                            <p className="mt-2 text-[11px] text-muted-foreground">
                              Profit, margin, markup, tax and the VAT-inclusive prices are always calculated from
                              Cost, Selling and Tax %.
                            </p>
                          </Panel>
                        </div>
                      </TabsContent>

                      <TabsContent value="codes" className="pt-2">
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-muted-foreground">
                              One item can have many barcodes. The main barcode leads the group. Each barcode has its
                              own unit, CF, cost, selling and stock.
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setChildDialog({
                                  initial: {
                                    ...DEFAULTS,
                                    "Item Name": form["Item Name"],
                                    "Item No": form["Item No"],
                                    Brand: form.Brand,
                                    Category: form.Category,
                                    Group: form.Group,
                                    Supplier: form.Supplier,
                                    "Supplier Code": form["Supplier Code"],
                                    TaxPer: form.TaxPer,
                                    MainItemBarcode: mainBarcode,
                                    MainItemName: cell(main, "Item Name"),
                                  },
                                  original: "",
                                  heading: "Add barcode to this item",
                                  description: `New barcode under main barcode ${mainBarcode}.`,
                                })
                              }
                            >
                              <Plus className="size-4" /> Add barcode
                            </Button>
                          </div>

                          <div className="overflow-x-auto rounded-md border border-border">
                            <table className="w-full min-w-[720px] text-left text-xs">
                              <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                                <tr>
                                  <th className="px-2 py-1.5 font-medium">Item Code</th>
                                  <th className="px-2 py-1.5 font-medium">Item Name</th>
                                  <th className="px-2 py-1.5 font-medium">Unit</th>
                                  <th className="px-2 py-1.5 text-right font-medium">CF</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Cost</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Selling</th>
                                  <th className="px-2 py-1.5 text-right font-medium">Stock</th>
                                  <th className="px-2 py-1.5 font-medium">Role</th>
                                  <th className="px-2 py-1.5" />
                                </tr>
                              </thead>
                              <tbody>
                                {chips.map(({ row: chipRow, isMain }) => {
                                  const kidBarcode = cell(chipRow, "Item Barcode");
                                  const stock = rowNumber(chipRow, "Stock");
                                  const active = kidBarcode === focusBarcode;
                                  return (
                                    <tr
                                      key={kidBarcode}
                                      onClick={() => applyRow(chipRow)}
                                      className={cn(
                                        "cursor-pointer border-t border-border/70 hover:bg-muted/40",
                                        active && "bg-primary/5",
                                      )}
                                    >
                                      <td className="px-2 py-1.5 font-mono">{kidBarcode}</td>
                                      <td className="max-w-[240px] truncate px-2 py-1.5" title={cell(chipRow, "Item Name")}>
                                        {cell(chipRow, "Item Name") || "—"}
                                      </td>
                                      <td className="px-2 py-1.5">{cell(chipRow, "Unit") || "PCS"}</td>
                                      <td className="px-2 py-1.5 text-right tabular-nums">{cell(chipRow, "CF") || "1"}</td>
                                      <td className="px-2 py-1.5 text-right tabular-nums">{cell(chipRow, "Cost") || "—"}</td>
                                      <td className="px-2 py-1.5 text-right tabular-nums">{cell(chipRow, "Selling") || "—"}</td>
                                      <td className={cn("px-2 py-1.5 text-right tabular-nums", stock !== null && stock < 0 && "text-destructive")}>
                                        {cell(chipRow, "Stock") || "0"}
                                      </td>
                                      <td className="px-2 py-1.5">
                                        {isMain ? <Badge variant="secondary">Main</Badge> : <Badge variant="outline">Child</Badge>}
                                      </td>
                                      <td className="px-2 py-1.5">
                                        {isMain ? null : (
                                          <div className="flex justify-end gap-1">
                                            <Button
                                              type="button"
                                              size="icon"
                                              variant="ghost"
                                              className="size-6"
                                              aria-label={`Edit ${kidBarcode}`}
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                applyRow(chipRow);
                                                setTab("general");
                                              }}
                                            >
                                              <Pencil className="size-3" />
                                            </Button>
                                            <Button
                                              type="button"
                                              size="icon"
                                              variant="ghost"
                                              className="size-6 text-destructive"
                                              aria-label={`Delete ${kidBarcode}`}
                                              disabled={busy}
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                void remove(kidBarcode);
                                              }}
                                            >
                                              <Trash2 className="size-3" />
                                            </Button>
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </TabsContent>

                      <TabsContent value="flags" className="pt-2">
                        <Panel title="Stock & Flags">
                          <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">
                            {number("Stock", "Stock")}
                            {number("Stock Multi", "Stock Multi")}
                            {number("Pack Qty", "Pack Qty")}
                            {text("Class", "Class")}
                            {number("Excise%", "Excise %")}
                          </div>
                          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {check("Is Active", "Is active")}
                            {check("IsHide", "Hide in POS")}
                            {check("IsNonStockItem", "Non-stock item")}
                            {check("Is Batch", "Batch item")}
                            {check("IsPrefixItem", "Prefix item")}
                            {check("IsMainBundleItem", "Main bundle item")}
                            {check("IsBundleItem", "Bundle item")}
                            {check("Allow Selling Edit", "Allow selling edit")}
                            {check("Allow Cost Edit", "Allow cost edit")}
                          </div>
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            The main/child role is set by the barcode list. A row with children is a main item.
                          </p>
                        </Panel>
                      </TabsContent>
                    </Tabs>
                  </div>

                  {/* Product image + actions (image 4 right column) */}
                  <div className="space-y-2">
                    <Panel title="Product Image">
                      <div className="grid aspect-square w-full place-items-center rounded border border-dashed border-border bg-muted/30 text-center">
                        <div>
                          <ImageOff className="mx-auto size-8 text-muted-foreground/60" />
                          <p className="mt-1 text-[11px] text-muted-foreground">No Product Image Available</p>
                        </div>
                      </div>
                    </Panel>
                    <div className="grid gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="justify-start"
                        title="Print Barcode (F8)"
                        onClick={() => window.dispatchEvent(new CustomEvent("stk:open-module", { detail: "labels" }))}
                      >
                        <Printer className="size-3.5" /> Print Barcode (F8)
                      </Button>
                      <Button type="button" size="sm" variant="outline" className="justify-start" onClick={onSearch}>
                        <Search className="size-3.5" /> Item Search (F3)
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              <DialogFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2 sm:justify-between">
                <div className="flex items-center gap-1">
                  {navButton("First record", nav.first, <SkipBack className="size-3.5" />)}
                  {navButton("Previous record", nav.prev, <ChevronLeft className="size-3.5" />)}
                  {navButton("Next record", nav.next, <ChevronRight className="size-3.5" />)}
                  {navButton("Last record", nav.last, <SkipForward className="size-3.5" />)}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-1"
                    disabled={busy || loading}
                    onClick={() => void load(focusBarcode || target)}
                  >
                    <RefreshCw className="size-3.5" /> Refresh Stock
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={onAdd} title="Add (F9)">
                    <Plus className="size-3.5" /> Add (F9)
                  </Button>
                  <BusyButton
                    type="button"
                    size="sm"
                    busy={busy}
                    disabled={!form["Item Barcode"].trim() || !form["Item Name"].trim()}
                    onClick={() => void save()}
                    title="Save (Ctrl+E)"
                  >
                    <Check className="size-3.5" /> Save (Ctrl+E)
                  </BusyButton>
                  <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={busy}>
                    Cancel (Esc)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void toggleActive()}
                  >
                    {inactive ? "Activate" : "De-Activate"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={busy}
                    onClick={() => void remove(focusBarcode)}
                  >
                    <Trash2 className="size-3.5" /> Delete
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {childDialog ? (
        <RowDialog
          initial={childDialog.initial}
          originalBarcode={childDialog.original}
          heading={childDialog.heading}
          description={childDialog.description}
          onClose={() => setChildDialog(null)}
          onSaved={() => {
            setChildDialog(null);
            void load(target);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

// ---------- F3 item search (image 5) ----------

function SearchDialog({
  categories,
  onClose,
  onOpen,
}: {
  categories: { name: string; groups: { name: string }[] }[];
  onClose: () => void;
  onOpen: (barcode: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [group, setGroup] = useState("");
  const [view, setView] = useState("all");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ q, view, page: "1", size: "50" });
    if (category) params.set("category", category);
    if (group) params.set("group", group);
    getJson<ListResponse>(`/api/master/items?${params.toString()}`)
      .then((response) => {
        if (!alive) return;
        setRows(response.rows ?? []);
        setTotal(response.total ?? 0);
        setActive(0);
      })
      .catch(() => {
        if (alive) {
          setRows([]);
          setTotal(0);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [q, view, category, group]);

  const flat = useMemo(() => {
    const out: { row: Row; isChild: boolean; hasKids: boolean }[] = [];
    for (const row of rows) {
      const kids = Array.isArray(row.children) ? (row.children as Row[]) : [];
      out.push({ row, isChild: false, hasKids: kids.length > 0 });
      for (const kid of kids) out.push({ row: kid, isChild: true, hasKids: false });
    }
    return out;
  }, [rows]);

  useEffect(() => {
    document.getElementById(`f3-row-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((index) => Math.min(flat.length - 1, index + 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((index) => Math.max(0, index - 1));
      } else if (event.key === "Enter") {
        const hit = flat[active];
        if (hit) {
          event.preventDefault();
          onOpen(cell(hit.row, "Item Barcode"));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flat, active, onOpen]);

  const groups = categories.find((item) => item.name === category)?.groups ?? [];

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-3 overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Search className="size-4" /> Item Search (F3)
          </DialogTitle>
          <DialogDescription>
            Type a barcode, item name or Item No. Press Enter to open the item, Esc to close.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={inputRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search barcode, name, Item No..."
              className="pl-8"
            />
          </div>
          <select
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setGroup("");
            }}
            aria-label="Category"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring"
          >
            <option value="">All categories</option>
            {categories.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            aria-label="Group"
            disabled={!category}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring disabled:opacity-50"
          >
            <option value="">All groups</option>
            {groups.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            value={view}
            onChange={(event) => setView(event.target.value)}
            aria-label="View"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring"
          >
            {VIEWS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="sticky top-0 z-10 bg-muted text-[11px] text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Item Code</th>
                <th className="px-2 py-1.5 font-medium">Item Name</th>
                <th className="px-2 py-1.5 font-medium">Unit</th>
                <th className="px-2 py-1.5 text-right font-medium">CF</th>
                <th className="px-2 py-1.5 text-right font-medium">Cost</th>
                <th className="px-2 py-1.5 text-right font-medium">Selling</th>
                <th className="px-2 py-1.5 text-right font-medium">Stock</th>
                <th className="px-2 py-1.5 font-medium">Type</th>
              </tr>
            </thead>
            <tbody>
              {loading && flat.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-sm text-muted-foreground">
                    Searching…
                  </td>
                </tr>
              ) : null}
              {!loading && flat.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-sm text-muted-foreground">
                    No items match this search.
                  </td>
                </tr>
              ) : null}
              {flat.map(({ row, isChild, hasKids }, index) => {
                const barcode = cell(row, "Item Barcode");
                const m = metrics(row);
                const hidden = cell(row, "IsHide") === "true";
                return (
                  <tr
                    key={`${barcode}-${index}`}
                    id={`f3-row-${index}`}
                    onMouseEnter={() => setActive(index)}
                    onDoubleClick={() => onOpen(barcode)}
                    onClick={() => setActive(index)}
                    className={cn(
                      "cursor-pointer border-t border-border/60",
                      index === active ? "bg-primary/10" : "hover:bg-muted/40",
                      cell(row, "Is Active") === "false" && "opacity-60",
                    )}
                  >
                    <td className="px-2 py-1.5 font-mono">{barcode}</td>
                    <td className="max-w-[260px] px-2 py-1.5">
                      <span className="block truncate" title={cell(row, "Item Name")}>
                        {isChild ? "↳ " : ""}
                        {cell(row, "Item Name") || "—"}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {[cell(row, "Category"), cell(row, "Group"), cell(row, "Brand")].filter(Boolean).join(" › ")}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">{cell(row, "Unit") || "PCS"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{cell(row, "CF") || "1"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{cell(row, "Cost") || "—"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{cell(row, "Selling") || "—"}</td>
                    <td className={cn("px-2 py-1.5 text-right tabular-nums", m.stock !== null && m.stock < 0 && "text-destructive")}>
                      {m.stock === null ? "—" : formatNumber(m.stock, 2)}
                    </td>
                    <td className="px-2 py-1.5">
                      {isChild ? (
                        <Badge variant="outline" className="text-[10px]">Child</Badge>
                      ) : hasKids ? (
                        <Badge variant="secondary" className="text-[10px]">Multi</Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">Single</Badge>
                      )}
                      {hidden ? <Badge variant="outline" className="ml-1 text-[10px]">Hidden</Badge> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <DialogFooter className="flex-row flex-wrap items-center justify-between gap-2 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {formatNumber(total, 0)} item{total === 1 ? "" : "s"} found
            {total > flat.length ? ` · showing the first ${flat.length} rows` : ""}
          </span>
          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] text-muted-foreground sm:inline">↑ ↓ move · Enter open · Esc close</span>
            <Button
              type="button"
              size="sm"
              disabled={!flat[active]}
              onClick={() => flat[active] && onOpen(cell(flat[active].row, "Item Barcode"))}
            >
              Open selected
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- upload dialog ----------

function UploadDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"replace" | "merge">("replace");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResponse | null>(null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("mode", mode);
      const response = await sendForm<ImportResponse>("/api/master/import", data);
      setResult(response);
      onChanged();
    } catch (caught) {
      setError(errorMessage(caught, "Could not import the file."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Upload master sheet</DialogTitle>
          <DialogDescription>
            Upload the whole sheet (Excel or CSV) with the 43 master columns. The engine reads every row, groups
            the barcodes under one main barcode, then saves the file.
          </DialogDescription>
        </DialogHeader>

        {error ? <Notice tone="error" title="Import failed">{error}</Notice> : null}

        {result ? (
          <div className="space-y-3">
            <Notice tone="success" title="Sheet saved">
              {formatNumber(result.rows)} rows saved · {formatNumber(result.items)} items ·{" "}
              {formatNumber(result.multi_items)} multi-barcode items · {formatNumber(result.single_items)} single
              items · {formatNumber(result.child_barcodes)} child barcodes
              {result.queued ? ". Sync to Supabase is queued." : "."}
            </Notice>
            {result.missing_headers.length ? (
              <Notice tone="warning" title="Columns not found in the file">
                {result.missing_headers.join(", ")}
              </Notice>
            ) : null}
            {result.extra_columns.length ? (
              <p className="text-xs text-muted-foreground">
                Extra columns ignored: {result.extra_columns.join(", ")}
              </p>
            ) : null}
            {result.warnings.length ? (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">
                  Warnings ({formatNumber(result.warning_count)}):
                </p>
                <div className="max-h-48 overflow-y-auto rounded-md border border-border bg-muted/30 p-2 font-mono text-xs">
                  {result.warnings.slice(0, 200).map((line, index) => (
                    <p key={index}>{line}</p>
                  ))}
                  {result.warning_count > 200 ? <p>… and {result.warning_count - 200} more.</p> : null}
                </div>
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <>
            <FileDrop
              accept=".xlsx,.xlsm,.xls,.csv,.txt,.tsv"
              label="Master sheet file"
              hint="Click to choose an Excel (.xlsx) or CSV file"
              file={file}
              onFile={setFile}
              disabled={busy}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode("replace")}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                  mode === "replace" ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
                )}
              >
                <span className="font-medium">Replace all</span>
                <span className="block text-xs text-muted-foreground">Delete all old rows, then save this file.</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("merge")}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                  mode === "merge" ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
                )}
              >
                <span className="font-medium">Merge</span>
                <span className="block text-xs text-muted-foreground">Keep old rows. Add or update rows in this file.</span>
              </button>
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <BusyButton type="button" busy={busy} disabled={!file} onClick={() => void upload()}>
                <Upload className="size-4" /> Upload and group
              </BusyButton>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- workspace (image 3) ----------

type CategoryNode = {
  name: string;
  barcodes: number;
  items: number;
  groups: {
    name: string;
    barcodes: number;
    items: number;
    brands: { name: string; barcodes: number; items: number }[];
  }[];
};

export default function MasterDataWorkspace() {
  const [tree, setTree] = useState<TreeResponse | null>(null);
  const [list, setList] = useState<ListResponse | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => {
    setTick((value) => value + 1);
    void refreshCatalogue();
  }, []);

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState("all");
  const [category, setCategory] = useState("");
  const [group, setGroup] = useState("");
  const [brand, setBrand] = useState("");
  const [page, setPage] = useState(1);
  const [openCats, setOpenCats] = useState<Set<string>>(new Set());
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [treeFilter, setTreeFilter] = useState("");

  const [selected, setSelected] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [detailSearch, setDetailSearch] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newRow, setNewRow] = useState<Form | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [q, view, category, group, brand]);

  useEffect(() => {
    let alive = true;
    getJson<TreeResponse>("/api/master/tree")
      .then((response) => {
        if (alive) setTree(response);
      })
      .catch((caught) => {
        if (alive) setLoadError(errorMessage(caught, "Could not load the item master summary."));
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({
      q,
      view,
      page: String(page),
      size: "50",
    });
    if (category) params.set("category", category);
    if (group) params.set("group", group);
    if (brand) params.set("brand", brand);
    getJson<ListResponse>(`/api/master/items?${params.toString()}`)
      .then((response) => {
        if (!alive) return;
        setList(response);
        setLoadError("");
      })
      .catch((caught) => {
        if (alive) setLoadError(errorMessage(caught, "Could not load the item list."));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [q, view, category, group, brand, page, tick]);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getJson<SyncStatus>("/api/sync")
        .then((response) => {
          if (alive) setSync(response);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [tick]);

  // F3 opens the item search (image 5). F9 adds a new item when no detail popup is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (selected) return;
      if (event.key === "F3") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (event.key === "F9") {
        event.preventDefault();
        setNewRow({ ...DEFAULTS, Category: category, Group: group, Brand: brand });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, category, group, brand]);

  async function runSync() {
    setSyncing(true);
    setNotice(null);
    try {
      const result = await sendJson<SyncRun>("/api/sync/run", {});
      setNotice({
        tone: result.ok ? "success" : "error",
        text: result.detail || (result.ok ? "Sync finished." : "Sync failed."),
      });
      refresh();
    } catch (caught) {
      setNotice({ tone: "error", text: errorMessage(caught, "Sync failed.") });
    } finally {
      setSyncing(false);
    }
  }

  const categories = useMemo<CategoryNode[]>(() => {
    const cats = new Map<
      string,
      {
        name: string;
        barcodes: number;
        items: number;
        groups: Map<string, { name: string; barcodes: number; items: number; brands: { name: string; barcodes: number; items: number }[] }>;
      }
    >();
    for (const row of tree?.tree ?? []) {
      let cat = cats.get(row.category);
      if (!cat) {
        cat = { name: row.category, barcodes: 0, items: 0, groups: new Map() };
        cats.set(row.category, cat);
      }
      cat.barcodes += row.barcodes;
      cat.items += row.items;
      let grp = cat.groups.get(row.grp);
      if (!grp) {
        grp = { name: row.grp, barcodes: 0, items: 0, brands: [] };
        cat.groups.set(row.grp, grp);
      }
      grp.barcodes += row.barcodes;
      grp.items += row.items;
      grp.brands.push({ name: row.brand, barcodes: row.barcodes, items: row.items });
    }
    return [...cats.values()]
      .map((cat) => ({
        ...cat,
        groups: [...cat.groups.values()]
          .map((grp) => ({ ...grp, brands: grp.brands.sort((a, b) => a.name.localeCompare(b.name)) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [tree]);

  const totals = tree?.totals;
  const cloudLabel = sync ? (CLOUD_LABEL[sync.cloud] ?? sync.cloud) : "Sync status…";
  const cloudTone = sync?.cloud === "connected" ? "success" : sync?.cloud === "unavailable" ? "error" : "info";

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, value: string) =>
    setter((current) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });

  const pickCategory = (name: string) => {
    if (category === name) {
      setCategory("");
      setGroup("");
      setBrand("");
    } else {
      setCategory(name);
      setGroup("");
      setBrand("");
      setOpenCats((current) => new Set(current).add(name));
    }
  };
  const pickGroup = (cat: string, grp: string) => {
    setOpenCats((current) => new Set(current).add(cat));
    if (group === grp && category === cat && !brand) {
      setGroup("");
    } else {
      setCategory(cat);
      setGroup(grp);
      setBrand("");
    }
  };
  const pickBrand = (cat: string, grp: string, name: string) => {
    setOpenCats((current) => new Set(current).add(cat));
    setOpenGroups((current) => new Set(current).add(`${cat}|${grp}`));
    setCategory(cat);
    setGroup(grp);
    setBrand((current) => (current === name ? "" : name));
  };

  const clearFilters = () => {
    setSearch("");
    setQ("");
    setView("all");
    setCategory("");
    setGroup("");
    setBrand("");
    setPage(1);
  };
  const hasFilter = Boolean(search || view !== "all" || category || group || brand);

  const rows = list?.rows ?? [];
  const flatRows = useMemo(() => {
    const out: { row: Row; isChild: boolean; hasKids: boolean }[] = [];
    for (const row of rows) {
      const kids = Array.isArray(row.children) ? (row.children as Row[]) : [];
      out.push({ row, isChild: false, hasKids: kids.length > 0 });
      for (const kid of kids) out.push({ row: kid, isChild: true, hasKids: false });
    }
    return out;
  }, [rows]);

  const navFor = useCallback(
    (barcode: string): DetailNav => {
      const index = flatRows.findIndex((entry) => cell(entry.row, "Item Barcode") === barcode);
      if (index < 0) return {};
      return {
        first: index > 0 ? cell(flatRows[0].row, "Item Barcode") : undefined,
        prev: index > 0 ? cell(flatRows[index - 1].row, "Item Barcode") : undefined,
        next: index < flatRows.length - 1 ? cell(flatRows[index + 1].row, "Item Barcode") : undefined,
        last: index < flatRows.length - 1 ? cell(flatRows[flatRows.length - 1].row, "Item Barcode") : undefined,
      };
    },
    [flatRows],
  );

  const treeQuery = treeFilter.trim().toLowerCase();
  const visibleCategories = useMemo(() => {
    if (!treeQuery) return categories;
    return categories
      .map((cat) => {
        const catHit = cat.name.toLowerCase().includes(treeQuery);
        const groups = cat.groups
          .map((grp) => {
            const grpHit = grp.name.toLowerCase().includes(treeQuery);
            const brands = grpHit ? grp.brands : grp.brands.filter((itemBrand) => itemBrand.name.toLowerCase().includes(treeQuery));
            return { ...grp, brands };
          })
          .filter((grp) => catHit || grp.name.toLowerCase().includes(treeQuery) || grp.brands.length > 0);
        return { ...cat, groups };
      })
      .filter((cat) => cat.name.toLowerCase().includes(treeQuery) || cat.groups.length > 0);
  }, [categories, treeQuery]);

  const recordStart = list && flatRows.length > 0 ? (list.page - 1) * list.size + 1 : 0;
  const recordEnd = list && flatRows.length > 0 ? recordStart + flatRows.length - 1 : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      {/* Toolbar (image 3 title bar) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h1 className="text-lg font-semibold tracking-tight">Item Master</h1>
          <p className="hidden text-xs text-muted-foreground md:block">
            {totals
              ? `${formatNumber(totals.items, 0)} items · ${formatNumber(totals.barcodes, 0)} barcodes`
              : "One main barcode leads its group."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={cloudTone === "success" ? "secondary" : cloudTone === "error" ? "destructive" : "outline"}>
            {cloudLabel}
            {sync && sync.pending > 0 ? ` · ${sync.pending} waiting` : ""}
          </Badge>
          {sync && sync.failed > 0 ? <Badge variant="destructive">{sync.failed} failed</Badge> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => setSearchOpen(true)} title="Item search (F3)">
            <Search className="size-4" /> F3 Search
          </Button>
          <BusyButton type="button" variant="outline" size="sm" busy={syncing} onClick={() => void runSync()}>
            <RefreshCw className="size-4" /> Sync now
          </BusyButton>
          <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
            <Upload className="size-4" /> Upload master file
          </Button>
        </div>
      </div>

      {loadError ? <Notice tone="error" title="Item master">{loadError}</Notice> : null}
      {notice ? (
        <Notice tone={notice.tone} title={notice.tone === "error" ? "Sync" : "Sync finished"}>
          {notice.text}
        </Notice>
      ) : null}
      {sync?.last_error && !notice ? (
        <Notice tone="warning" title="Last sync error">{sync.last_error}</Notice>
      ) : null}

      {tree && totals && totals.barcodes === 0 ? (
        <SectionCard title="No items yet" description="Upload the master sheet to build the item master.">
          <EmptyState>
            <p className="mb-3">The item master is empty. Upload the whole Excel or CSV sheet to start.</p>
            <Button type="button" onClick={() => setUploadOpen(true)}>
              <Upload className="size-4" /> Upload master file
            </Button>
          </EmptyState>
        </SectionCard>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2">
          {/* Group tree */}
          <aside className="hidden w-60 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:flex">
            <div className="border-b border-border px-2.5 py-1.5">
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Group Name</p>
              <Input
                value={treeFilter}
                onChange={(event) => setTreeFilter(event.target.value)}
                placeholder="Type to search"
                className="mt-1.5 h-7 px-2 text-xs"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              <button
                type="button"
                onClick={() => {
                  setCategory("");
                  setGroup("");
                  setBrand("");
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[13px] hover:bg-muted",
                  !category && "bg-muted font-medium",
                )}
              >
                <span>All items</span>
                <span className="text-[11px] tabular-nums text-muted-foreground">{formatNumber(totals?.items ?? 0, 0)}</span>
              </button>
              {visibleCategories.map((cat) => {
                const catOpen = Boolean(treeQuery) || openCats.has(cat.name);
                const catActive = category === cat.name;
                return (
                  <div key={cat.name} className="mt-0.5">
                    <div className={cn("flex items-center gap-0.5 rounded-md text-[13px] hover:bg-muted", catActive && !group && "bg-muted font-medium")}>
                      <button
                        type="button"
                        aria-label={catOpen ? "Collapse" : "Expand"}
                        className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
                        onClick={() => toggleSet(setOpenCats, cat.name)}
                      >
                        {catOpen ? <ChevronDown className="size-3.5" /> : <ChevronClosed className="size-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => pickCategory(cat.name)}
                        className="flex min-w-0 flex-1 items-center justify-between py-1 pr-1.5 text-left"
                        title={cat.name}
                      >
                        <span className="truncate">{cat.name}</span>
                        <span className="ml-2 text-[11px] tabular-nums text-muted-foreground">{formatNumber(cat.items, 0)}</span>
                      </button>
                    </div>
                    {catOpen ? (
                      <div className="ml-3 border-l border-border pl-1">
                        {cat.groups.map((grp) => {
                          const groupKey = `${cat.name}|${grp.name}`;
                          const grpOpen = Boolean(treeQuery) || openGroups.has(groupKey);
                          const grpActive = category === cat.name && group === grp.name;
                          return (
                            <div key={grp.name}>
                              <div className={cn("flex items-center gap-0.5 rounded-md text-[13px] hover:bg-muted", grpActive && !brand && "bg-muted font-medium")}>
                                <button
                                  type="button"
                                  aria-label={grpOpen ? "Collapse" : "Expand"}
                                  className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
                                  onClick={() => toggleSet(setOpenGroups, groupKey)}
                                >
                                  {grpOpen ? <ChevronDown className="size-3.5" /> : <ChevronClosed className="size-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => pickGroup(cat.name, grp.name)}
                                  className="flex min-w-0 flex-1 items-center justify-between py-1 pr-1.5 text-left"
                                  title={grp.name}
                                >
                                  <span className="truncate">{grp.name}</span>
                                  <span className="ml-2 text-[11px] tabular-nums text-muted-foreground">{formatNumber(grp.items, 0)}</span>
                                </button>
                              </div>
                              {grpOpen ? (
                                <div className="ml-3 border-l border-border pl-1">
                                  {grp.brands.map((itemBrand) => {
                                    const brandActive =
                                      category === cat.name && group === grp.name && brand === itemBrand.name;
                                    return (
                                      <button
                                        key={itemBrand.name}
                                        type="button"
                                        onClick={() => pickBrand(cat.name, grp.name, itemBrand.name)}
                                        className={cn(
                                          "flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[13px] hover:bg-muted",
                                          brandActive && "bg-muted font-medium",
                                        )}
                                        title={itemBrand.name}
                                      >
                                        <span className="truncate">{itemBrand.name}</span>
                                        <span className="ml-2 text-[11px] tabular-nums text-muted-foreground">{formatNumber(itemBrand.items, 0)}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* List */}
          <section className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search barcode, name, Item No... (F3)"
                  className="h-8 pl-8 text-sm"
                />
              </div>
              <select
                value={view}
                onChange={(event) => setView(event.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                aria-label="View"
              >
                {VIEWS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {hasFilter ? (
                <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setNewRow({ ...DEFAULTS, Category: category, Group: group, Brand: brand })}
              >
                <Plus className="size-4" /> Add item
              </Button>
            </div>

            {category || group || brand ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">Filter:</span>
                {category ? <Badge variant="secondary">{category}</Badge> : null}
                {group ? <Badge variant="secondary">{group}</Badge> : null}
                {brand ? <Badge variant="secondary">{brand}</Badge> : null}
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-[1180px] text-left text-[13px]">
                <thead className="sticky top-0 z-10 bg-muted text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">Item Code</th>
                    <th className="px-2 py-1.5 font-medium">Item Name</th>
                    <th className="px-2 py-1.5 font-medium">Unit</th>
                    <th className="px-2 py-1.5 text-right font-medium">Cost Price</th>
                    <th className="px-2 py-1.5 text-right font-medium">LP Price</th>
                    <th className="px-2 py-1.5 text-right font-medium">S Price</th>
                    <th className="px-2 py-1.5 text-right font-medium">Margin</th>
                    <th className="px-2 py-1.5 text-right font-medium">Profit</th>
                    <th className="px-2 py-1.5 text-right font-medium">Tax</th>
                    <th className="px-2 py-1.5 text-right font-medium">Tax Per</th>
                    <th className="px-2 py-1.5 text-right font-medium">Selling (Inc VAT)</th>
                    <th className="px-2 py-1.5 text-right font-medium">Stock</th>
                    <th className="px-2 py-1.5 font-medium">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && flatRows.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-3 py-10 text-center text-sm text-muted-foreground">
                        Loading items…
                      </td>
                    </tr>
                  ) : null}
                  {!loading && flatRows.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-3 py-10 text-center text-sm text-muted-foreground">
                        No items match these filters.
                      </td>
                    </tr>
                  ) : null}
                  {flatRows.map(({ row, isChild, hasKids }, index) => {
                    const barcode = cell(row, "Item Barcode");
                    const m = metrics(row);
                    const inactive = cell(row, "Is Active") === "false";
                    const hidden = cell(row, "IsHide") === "true";
                    const isSelected = selectedRow === barcode;
                    const path = [cell(row, "Category"), cell(row, "Group"), cell(row, "Brand")].filter(Boolean).join(" › ");
                    return (
                      <tr
                        key={`${barcode}-${index}`}
                        title="Double-click to open this item"
                        onMouseDown={() => setSelectedRow(barcode)}
                        onDoubleClick={() => setSelected(barcode)}
                        className={cn(
                          "cursor-default border-b border-border/50 transition-colors hover:bg-muted/40",
                          isChild && "bg-muted/20",
                          isSelected && "bg-primary/10 hover:bg-primary/10",
                          inactive && "opacity-60",
                        )}
                      >
                        <td className={cn("px-2 py-1 font-mono text-xs whitespace-nowrap", isChild && "pl-5 text-muted-foreground")}>
                          {isChild ? "↳ " : ""}
                          {barcode}
                        </td>
                        <td className="max-w-[300px] px-2 py-1">
                          <span className="block truncate font-medium" title={cell(row, "Item Name")}>
                            {cell(row, "Item Name") || "—"}
                            {hidden ? <Badge variant="outline" className="ml-1.5 text-[10px]">Hidden</Badge> : null}
                          </span>
                          {!isChild && path ? (
                            <span className="block truncate text-[11px] text-muted-foreground" title={path}>{path}</span>
                          ) : null}
                        </td>
                        <td className="px-2 py-1 text-xs">{cell(row, "Unit") || "PCS"}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{m.cost === null ? "—" : formatNumber(m.cost, 2)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{m.lp === null ? "—" : formatNumber(m.lp, 2)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{m.selling === null ? "—" : formatNumber(m.selling, 2)}</td>
                        <td className={cn("px-2 py-1 text-right tabular-nums", m.margin !== null && m.margin < 0 && "text-destructive")}>
                          {show(m.margin, 2)}
                        </td>
                        <td className={cn("px-2 py-1 text-right tabular-nums", m.profit !== null && m.profit < 0 && "text-destructive")}>
                          {show(m.profit, 2)}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums">{show(m.tax, 2)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{formatNumber(m.taxPer, 2)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{show(m.salesInc, 2)}</td>
                        <td className={cn("px-2 py-1 text-right tabular-nums", m.stock !== null && m.stock < 0 && "font-medium text-destructive")}>
                          {m.stock === null ? "—" : formatNumber(m.stock, 2)}
                        </td>
                        <td className="px-2 py-1">
                          {isChild ? (
                            <Badge variant="outline" className="text-[10px]">Child</Badge>
                          ) : hasKids ? (
                            <Badge variant="secondary" className="text-[10px]">Multi</Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">Single</Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                Double-click a row to open the item. <span className="hidden sm:inline">F3 opens search.</span>
              </span>
              <div className="flex items-center gap-1.5">
                {list ? (
                  <span className="mr-1 tabular-nums">
                    Record {formatNumber(recordStart, 0)}–{formatNumber(recordEnd, 0)} of {formatNumber(list.total, 0)}
                    {list.pages > 1 ? ` · page ${list.page} of ${list.pages}` : ""}
                  </span>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="First page"
                  disabled={!list || list.page <= 1 || loading}
                  onClick={() => setPage(1)}
                >
                  <SkipBack className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="Previous page"
                  disabled={!list || list.page <= 1 || loading}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="Next page"
                  disabled={!list || list.page >= list.pages || loading}
                  onClick={() => setPage((value) => value + 1)}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="Last page"
                  disabled={!list || list.page >= list.pages || loading}
                  onClick={() => list && setPage(list.pages)}
                >
                  <SkipForward className="size-3.5" />
                </Button>
              </div>
            </div>
          </section>
        </div>
      )}

      {selected ? (
        <ItemDetailDialog
          key={selected}
          barcode={selected}
          nav={navFor(selected)}
          onClose={() => setSelected(null)}
          onChanged={refresh}
          onAdd={() => setNewRow({ ...DEFAULTS })}
          onSearch={() => setDetailSearch(true)}
        />
      ) : null}

      {detailSearch ? (
        <SearchDialog
          categories={categories}
          onClose={() => setDetailSearch(false)}
          onOpen={(barcode) => {
            setDetailSearch(false);
            setSelected(barcode);
          }}
        />
      ) : null}

      {searchOpen ? (
        <SearchDialog
          categories={categories}
          onClose={() => setSearchOpen(false)}
          onOpen={(barcode) => {
            setSearchOpen(false);
            setSelected(barcode);
          }}
        />
      ) : null}

      {uploadOpen ? <UploadDialog onClose={() => setUploadOpen(false)} onChanged={refresh} /> : null}

      {newRow ? (
        <RowDialog
          initial={newRow}
          originalBarcode=""
          heading="Add item"
          description="Type a new barcode, name and prices. To add a barcode to an existing item, open the item and use its Multiple Itemcodes tab."
          onClose={() => setNewRow(null)}
          onSaved={(barcode) => {
            setNewRow(null);
            refresh();
            if (barcode) setSelected(barcode);
          }}
        />
      ) : null}
    </div>
  );
}
