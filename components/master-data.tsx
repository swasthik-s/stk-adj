"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Barcode,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronRight as ChevronClosed,
  Layers,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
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
  StatCard,
} from "@/components/ui-kit";
import { errorMessage, formatNumber, getJson, sendForm, sendJson } from "@/lib/api";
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
  return { tax, margin, markup, salesInc, costInc };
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

// ---------- item editor (main row + barcodes) ----------

function ItemDialog({
  barcode,
  onClose,
  onChanged,
}: {
  barcode: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [main, setMain] = useState<Row | null>(null);
  const [children, setChildren] = useState<Row[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [originalBarcode, setOriginalBarcode] = useState(barcode);
  const [tab, setTab] = useState("primary");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [childDialog, setChildDialog] = useState<{ initial: Form; original: string; heading: string; description?: string } | null>(null);

  const apply = useCallback((detail: DetailResponse) => {
    if (!detail.ok || !detail.main) {
      setError(detail.detail || "Item not found.");
      setMain(null);
      return;
    }
    setMain(detail.main);
    setChildren(detail.children ?? []);
    setForm(toForm(detail.main));
    setOriginalBarcode(cell(detail.main, "Item Barcode"));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const detail = await getJson<DetailResponse>(`/api/master/item?barcode=${encodeURIComponent(barcode)}`);
      apply(detail);
    } catch (caught) {
      setError(errorMessage(caught, "Could not load this item."));
    } finally {
      setLoading(false);
    }
  }, [barcode, apply]);

  useEffect(() => {
    void load();
  }, [load]);

  const derived = useMemo(() => (form ? liveDerived(form) : null), [form]);
  const set = (key: string, value: string) => setForm((current) => (current ? { ...current, [key]: value } : current));

  async function saveMain() {
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      const detail = await sendJson<DetailResponse>("/api/master/item", { row: form, originalBarcode });
      apply(detail);
      onChanged();
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the item."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(bc: string) {
    const isMain = main !== null && bc === cell(main, "Item Barcode");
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
      await load();
    } catch (caught) {
      setError(errorMessage(caught, "Could not delete the row."));
    } finally {
      setBusy(false);
    }
  }

  const text = (key: string, label: string, hint?: string, mono = false) => (
    <Field label={label} hint={hint}>
      <Input
        value={form?.[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        className={mono ? "font-mono" : undefined}
      />
    </Field>
  );
  const number = (key: string, label?: string) => (
    <Field label={label ?? key}>
      <Input
        inputMode="decimal"
        value={form?.[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        className="tabular-nums"
      />
    </Field>
  );
  const check = (key: string, label: string) => (
    <CheckField
      label={label}
      checked={form?.[key] === "true"}
      onChange={(value) => set(key, value ? "true" : "false")}
    />
  );

  const unitChips = useMemo(() => {
    if (!form) return [];
    const chips = [{ unit: form.Unit || "PCS", cf: form.CF || "1", main: true }];
    for (const kid of children) {
      chips.push({ unit: cell(kid, "Unit") || "PCS", cf: cell(kid, "CF") || "1", main: false });
    }
    return chips;
  }, [form, children]);

  const isChildView = main !== null && cell(main, "MainItemBarcode") !== "" && cell(main, "Item Barcode") === barcode;

  return (
    <>
      <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
        <DialogContent className="flex max-h-[92vh] flex-col gap-3 overflow-hidden sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="truncate">{main ? cell(main, "Item Name") || "Item" : "Item"}</span>
              {main && cell(main, "IsMainItem") === "true" ? (
                <Badge variant="secondary">Multi · {children.length + 1} barcodes</Badge>
              ) : main ? (
                <Badge variant="outline">Single barcode</Badge>
              ) : null}
              {main && cell(main, "Is Active") === "false" ? <Badge variant="destructive">Inactive</Badge> : null}
            </DialogTitle>
            <DialogDescription>
              {main
                ? [cell(main, "Item Barcode"), cell(main, "Category"), cell(main, "Group"), cell(main, "Brand")]
                    .filter(Boolean)
                    .join(" › ")
                : "Loading item…"}
            </DialogDescription>
          </DialogHeader>

          {error ? <Notice tone="error" title="Problem">{error}</Notice> : null}

          {loading || !form || !main ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading item…</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
                <span className="text-xs font-medium text-muted-foreground">Barcodes:</span>
                {unitChips.map((chip, index) => (
                  <Badge key={index} variant={chip.main ? "default" : "outline"} className="tabular-nums">
                    {chip.unit} ({formatNumber(Number(chip.cf), 2)})
                  </Badge>
                ))}
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                  Stock: {show(toNumber(form.Stock), 2)}
                </span>
              </div>

              <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
                <TabsList className="w-full justify-start" variant="line">
                  <TabsTrigger value="primary">Primary</TabsTrigger>
                  <TabsTrigger value="pricing">Pricing</TabsTrigger>
                  <TabsTrigger value="barcodes">Barcodes ({children.length + 1})</TabsTrigger>
                  <TabsTrigger value="flags">Stock & flags</TabsTrigger>
                </TabsList>

                <div className="min-h-0 flex-1 overflow-y-auto py-2 pr-1">
                  <TabsContent value="primary" className="space-y-4">
                    {isChildView ? (
                      <Notice tone="info">
                        This row is a child barcode of {cell(main, "MainItemBarcode")}. Edit its values here or open
                        the barcodes list.
                      </Notice>
                    ) : null}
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
                      {text("MainItemBarcode", "Main barcode", "Empty for a single item or a main barcode.", true)}
                      {text("MainItemName", "Main item name", undefined)}
                    </div>
                  </TabsContent>

                  <TabsContent value="pricing" className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                      {number("Cost")}
                      {number("Selling")}
                      {number("Selling2", "Selling 2")}
                      {number("TaxPer", "Tax %")}
                      {number("LP Price", "LP Price")}
                      {number("WAC")}
                      {number("MRP Tax", "MRP Tax")}
                      {number("Net MRP", "Net MRP")}
                      {number("MRP2 Tax", "MRP2 Tax")}
                      {number("Net MRP2", "Net MRP2")}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      <DerivedBox
                        label="Margin %"
                        value={show(derived?.margin ?? null)}
                        tone={derived?.margin !== null && derived?.margin !== undefined && derived.margin < 0 ? "warn" : undefined}
                      />
                      <DerivedBox label="Markup %" value={show(derived?.markup ?? null)} />
                      <DerivedBox label="Tax" value={show(derived?.tax ?? null)} />
                      <DerivedBox label="Sales (Inc VAT)" value={show(derived?.salesInc ?? null)} />
                      <DerivedBox label="Cost Inc. VAT" value={show(derived?.costInc ?? null)} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      These values are always calculated from Cost, Selling and Tax %. You do not need to type them.
                    </p>
                  </TabsContent>

                  <TabsContent value="barcodes" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm text-muted-foreground">
                        One item can have many barcodes. The main barcode leads the group. Each barcode has its own
                        unit, CF, cost, selling and stock.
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
                              "MainItemBarcode": form["Item Barcode"],
                              "MainItemName": form["Item Name"],
                            },
                            original: "",
                            heading: "Add barcode to this item",
                            description: `New barcode under main barcode ${form["Item Barcode"]}.`,
                          })
                        }
                      >
                        <Plus className="size-4" /> Add barcode
                      </Button>
                    </div>

                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-muted/50 text-xs text-muted-foreground">
                          <tr>
                            <th className="px-2 py-2 font-medium">Barcode</th>
                            <th className="px-2 py-2 font-medium">Description</th>
                            <th className="px-2 py-2 font-medium">Unit</th>
                            <th className="px-2 py-2 text-right font-medium">CF</th>
                            <th className="px-2 py-2 text-right font-medium">Cost</th>
                            <th className="px-2 py-2 text-right font-medium">Selling</th>
                            <th className="px-2 py-2 text-right font-medium">Stock</th>
                            <th className="px-2 py-2 font-medium">Role</th>
                            <th className="px-2 py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-t border-border/70">
                            <td className="px-2 py-1.5 font-mono text-xs">{form["Item Barcode"]}</td>
                            <td className="max-w-[220px] truncate px-2 py-1.5" title={form["Item Name"]}>{form["Item Name"]}</td>
                            <td className="px-2 py-1.5">{form.Unit}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">{form.CF}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">{form.Cost || "—"}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">{form.Selling || "—"}</td>
                            <td className={cn("px-2 py-1.5 text-right tabular-nums", (toNumber(form.Stock) ?? 0) < 0 && "text-destructive")}>
                              {form.Stock || "0"}
                            </td>
                            <td className="px-2 py-1.5"><Badge variant="secondary">Main</Badge></td>
                            <td className="px-2 py-1.5" />
                          </tr>
                          {children.map((kid) => {
                            const kidBarcode = cell(kid, "Item Barcode");
                            return (
                              <tr key={kidBarcode} className="border-t border-border/70">
                                <td className="px-2 py-1.5 font-mono text-xs">{kidBarcode}</td>
                                <td className="max-w-[220px] truncate px-2 py-1.5" title={cell(kid, "Item Name")}>{cell(kid, "Item Name")}</td>
                                <td className="px-2 py-1.5">{cell(kid, "Unit")}</td>
                                <td className="px-2 py-1.5 text-right tabular-nums">{cell(kid, "CF")}</td>
                                <td className="px-2 py-1.5 text-right tabular-nums">{cell(kid, "Cost") || "—"}</td>
                                <td className="px-2 py-1.5 text-right tabular-nums">{cell(kid, "Selling") || "—"}</td>
                                <td className={cn("px-2 py-1.5 text-right tabular-nums", (rowNumber(kid, "Stock") ?? 0) < 0 && "text-destructive")}>
                                  {cell(kid, "Stock") || "0"}
                                </td>
                                <td className="px-2 py-1.5"><Badge variant="outline">Child</Badge></td>
                                <td className="px-2 py-1.5">
                                  <div className="flex justify-end gap-1">
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="ghost"
                                      className="size-7"
                                      aria-label={`Edit ${kidBarcode}`}
                                      onClick={() =>
                                        setChildDialog({
                                          initial: toForm(kid),
                                          original: kidBarcode,
                                          heading: `Edit barcode ${kidBarcode}`,
                                          description: `Child barcode of main ${form["Item Barcode"]}.`,
                                        })
                                      }
                                    >
                                      <Pencil className="size-3.5" />
                                    </Button>
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="ghost"
                                      className="size-7 text-destructive"
                                      aria-label={`Delete ${kidBarcode}`}
                                      disabled={busy}
                                      onClick={() => void remove(kidBarcode)}
                                    >
                                      <Trash2 className="size-3.5" />
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {children.length === 0 ? (
                            <tr className="border-t border-border/70">
                              <td colSpan={9} className="px-2 py-4 text-center text-xs text-muted-foreground">
                                No other barcodes. Press “Add barcode” to make this a multi-barcode item.
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  <TabsContent value="flags" className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-4">
                      {number("Stock")}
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
                    <p className="text-xs text-muted-foreground">
                      The main/child role is set by the barcode list. A row with children is a main item.
                    </p>
                  </TabsContent>
                </div>
              </Tabs>
            </>
          )}

          <DialogFooter className="gap-2 border-t border-border pt-3 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              className="text-destructive hover:text-destructive"
              disabled={busy || !main}
              onClick={() => main && void remove(cell(main, "Item Barcode"))}
            >
              <Trash2 className="size-4" /> Delete barcode
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                Close
              </Button>
              <BusyButton
                type="button"
                busy={busy}
                disabled={!form || !form["Item Barcode"].trim() || !form["Item Name"].trim()}
                onClick={() => void saveMain()}
              >
                <Check className="size-4" /> Save item
              </BusyButton>
            </div>
          </DialogFooter>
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
            void load();
            onChanged();
          }}
        />
      ) : null}
    </>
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

// ---------- workspace ----------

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
  const refresh = useCallback(() => setTick((value) => value + 1), []);

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState("all");
  const [category, setCategory] = useState("");
  const [group, setGroup] = useState("");
  const [brand, setBrand] = useState("");
  const [page, setPage] = useState(1);
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const [selected, setSelected] = useState<string | null>(null);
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

  const pickCategory = (name: string) => {
    setOpenCategory((current) => (current === name ? null : name));
    if (category === name) {
      setCategory("");
      setGroup("");
      setBrand("");
    } else {
      setCategory(name);
      setGroup("");
      setBrand("");
    }
  };
  const pickGroup = (cat: string, grp: string) => {
    setCategory(cat);
    setOpenCategory(cat);
    setOpenGroup((current) => (current === `${cat}|${grp}` ? null : `${cat}|${grp}`));
    if (group === grp && category === cat && !brand) {
      setGroup("");
    } else {
      setGroup(grp);
      setBrand("");
    }
  };
  const pickBrand = (cat: string, grp: string, name: string) => {
    setCategory(cat);
    setGroup(grp);
    setOpenCategory(cat);
    setOpenGroup(`${cat}|${grp}`);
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

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Item master</h1>
          <p className="text-sm text-muted-foreground">
            One main barcode leads its group. Every barcode has its own unit, CF, cost, selling and stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={cloudTone === "success" ? "secondary" : cloudTone === "error" ? "destructive" : "outline"}>
            {cloudLabel}
            {sync && sync.pending > 0 ? ` · ${sync.pending} waiting` : ""}
          </Badge>
          {sync && sync.failed > 0 ? <Badge variant="destructive">{sync.failed} failed</Badge> : null}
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

      {/* Stats */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <StatCard label="Items" value={formatNumber(totals?.items ?? 0, 0)} note={`${formatNumber(totals?.barcodes ?? 0, 0)} barcodes`} icon={Package} />
        <StatCard label="Multi-barcode items" value={formatNumber(totals?.multi_items ?? 0, 0)} note={`${formatNumber(totals?.child_barcodes ?? 0, 0)} child barcodes`} icon={Layers} />
        <StatCard label="Single barcode" value={formatNumber(Math.max(0, (totals?.items ?? 0) - (totals?.multi_items ?? 0)), 0)} note="No child barcodes" icon={Barcode} />
        <StatCard label="Negative stock" value={formatNumber(totals?.negative ?? 0, 0)} note="Barcodes below zero" icon={TriangleAlert} />
        <StatCard label="No selling price" value={formatNumber(totals?.no_price ?? 0, 0)} note={`${formatNumber(totals?.inactive ?? 0, 0)} inactive`} icon={TriangleAlert} />
      </div>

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
        <div className="flex gap-3">
          {/* Tree */}
          <aside className="hidden w-60 shrink-0 lg:block">
            <div className="sticky top-2 max-h-[calc(100vh-7rem)] overflow-y-auto rounded-lg border border-border bg-card">
              <div className="border-b border-border px-3 py-2">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Categories</p>
              </div>
              <div className="p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCategory("");
                    setGroup("");
                    setBrand("");
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted",
                    !category && "bg-muted font-medium",
                  )}
                >
                  <span>All items</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{formatNumber(totals?.items ?? 0, 0)}</span>
                </button>
                {categories.map((cat) => {
                  const catOpen = openCategory === cat.name;
                  const catActive = category === cat.name;
                  return (
                    <div key={cat.name} className="mt-0.5">
                      <div
                        className={cn(
                          "flex items-center gap-1 rounded-md text-sm hover:bg-muted",
                          catActive && !group && "bg-muted font-medium",
                        )}
                      >
                        <button
                          type="button"
                          aria-label={catOpen ? "Collapse" : "Expand"}
                          className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
                          onClick={() => setOpenCategory(catOpen ? null : cat.name)}
                        >
                          {catOpen ? <ChevronDown className="size-3.5" /> : <ChevronClosed className="size-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => pickCategory(cat.name)}
                          className="flex min-w-0 flex-1 items-center justify-between py-1.5 pr-2 text-left"
                          title={cat.name}
                        >
                          <span className="truncate">{cat.name}</span>
                          <span className="ml-2 text-xs tabular-nums text-muted-foreground">{formatNumber(cat.items, 0)}</span>
                        </button>
                      </div>
                      {catOpen ? (
                        <div className="ml-4 border-l border-border pl-1">
                          {cat.groups.map((grp) => {
                            const groupKey = `${cat.name}|${grp.name}`;
                            const grpOpen = openGroup === groupKey;
                            const grpActive = category === cat.name && group === grp.name;
                            return (
                              <div key={grp.name}>
                                <div
                                  className={cn(
                                    "flex items-center gap-1 rounded-md text-sm hover:bg-muted",
                                    grpActive && !brand && "bg-muted font-medium",
                                  )}
                                >
                                  <button
                                    type="button"
                                    aria-label={grpOpen ? "Collapse" : "Expand"}
                                    className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
                                    onClick={() => setOpenGroup(grpOpen ? null : groupKey)}
                                  >
                                    {grpOpen ? <ChevronDown className="size-3.5" /> : <ChevronClosed className="size-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => pickGroup(cat.name, grp.name)}
                                    className="flex min-w-0 flex-1 items-center justify-between py-1.5 pr-2 text-left"
                                    title={grp.name}
                                  >
                                    <span className="truncate">{grp.name}</span>
                                    <span className="ml-2 text-xs tabular-nums text-muted-foreground">{formatNumber(grp.items, 0)}</span>
                                  </button>
                                </div>
                                {grpOpen ? (
                                  <div className="ml-4 border-l border-border pl-1">
                                    {grp.brands.map((itemBrand) => {
                                      const brandActive = category === cat.name && group === grp.name && brand === itemBrand.name;
                                      return (
                                        <button
                                          key={itemBrand.name}
                                          type="button"
                                          onClick={() => pickBrand(cat.name, grp.name, itemBrand.name)}
                                          className={cn(
                                            "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted",
                                            brandActive && "bg-muted font-medium",
                                          )}
                                          title={itemBrand.name}
                                        >
                                          <span className="truncate">{itemBrand.name}</span>
                                          <span className="ml-2 text-xs tabular-nums text-muted-foreground">{formatNumber(itemBrand.items, 0)}</span>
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
            </div>
          </aside>

          {/* List */}
          <section className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search barcode, name, Item No..."
                  className="pl-8"
                />
              </div>
              <select
                value={view}
                onChange={(event) => setView(event.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                aria-label="View"
              >
                {VIEWS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {hasFilter ? (
                <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" onClick={() => setNewRow({ ...DEFAULTS })}>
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

            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="border-b border-border bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Item</th>
                    <th className="px-2 py-2 font-medium">Barcode</th>
                    <th className="px-2 py-2 font-medium">Item No</th>
                    <th className="px-2 py-2 font-medium">Unit</th>
                    <th className="px-2 py-2 text-right font-medium">CF</th>
                    <th className="px-2 py-2 text-right font-medium">Cost</th>
                    <th className="px-2 py-2 text-right font-medium">Selling</th>
                    <th className="px-2 py-2 text-right font-medium">Margin %</th>
                    <th className="px-2 py-2 text-right font-medium">Stock</th>
                    <th className="px-2 py-2 font-medium">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && rows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-10 text-center text-sm text-muted-foreground">Loading items…</td>
                    </tr>
                  ) : null}
                  {!loading && rows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-10 text-center text-sm text-muted-foreground">
                        No items match these filters.
                      </td>
                    </tr>
                  ) : null}
                  {rows.map((row) => {
                    const barcode = cell(row, "Item Barcode");
                    const kids = Array.isArray(row.children) ? (row.children as Row[]) : [];
                    const isMulti = cell(row, "IsMainItem") === "true" && kids.length > 0;
                    const stock = rowNumber(row, "Stock");
                    const margin = rowNumber(row, "Margin%");
                    const inactive = cell(row, "Is Active") === "false";
                    const hidden = cell(row, "IsHide") === "true";
                    return (
                      <RowGroup
                        key={barcode}
                        row={row}
                        kids={kids}
                        isMulti={isMulti}
                        stock={stock}
                        margin={margin}
                        inactive={inactive}
                        hidden={hidden}
                        onOpen={(code) => setSelected(code)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {list ? `${formatNumber(list.total, 0)} item${list.total === 1 ? "" : "s"}` : ""}
                {list && list.pages > 1 ? ` · page ${list.page} of ${list.pages}` : ""}
              </span>
              {list && list.pages > 1 ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={list.page <= 1 || loading}
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                  >
                    <ChevronLeft className="size-4" /> Prev
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={list.page >= list.pages || loading}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    Next <ChevronRight className="size-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      )}

      {selected ? (
        <ItemDialog key={selected} barcode={selected} onClose={() => setSelected(null)} onChanged={refresh} />
      ) : null}

      {uploadOpen ? <UploadDialog onClose={() => setUploadOpen(false)} onChanged={refresh} /> : null}

      {newRow ? (
        <RowDialog
          initial={newRow}
          originalBarcode=""
          heading="Add item"
          description="Type a new barcode, name and prices. To add a barcode to an existing item, open the item and use its Barcodes tab."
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

// ---------- grid rows ----------

function RowGroup({
  row,
  kids,
  isMulti,
  stock,
  margin,
  inactive,
  hidden,
  onOpen,
}: {
  row: Row;
  kids: Row[];
  isMulti: boolean;
  stock: number | null;
  margin: number | null;
  inactive: boolean;
  hidden: boolean;
  onOpen: (barcode: string) => void;
}) {
  const barcode = cell(row, "Item Barcode");
  return (
    <>
      <tr
        className={cn(
          "cursor-pointer border-b border-border/60 transition-colors hover:bg-muted/50",
          !isMulti && "border-b-border",
          inactive && "opacity-60",
        )}
        onClick={() => onOpen(barcode)}
      >
        <td className="max-w-[320px] px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium" title={cell(row, "Item Name")}>{cell(row, "Item Name") || "—"}</span>
            {hidden ? <Badge variant="outline">Hidden</Badge> : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {[cell(row, "Brand"), cell(row, "Category"), cell(row, "Group")].filter(Boolean).join(" › ")}
          </p>
        </td>
        <td className="px-2 py-2 font-mono text-xs">{barcode}</td>
        <td className="px-2 py-2 text-xs">{cell(row, "Item No") || "—"}</td>
        <td className="px-2 py-2 text-xs">{cell(row, "Unit") || "PCS"}</td>
        <td className="px-2 py-2 text-right text-xs tabular-nums">{cell(row, "CF") || "1"}</td>
        <td className="px-2 py-2 text-right tabular-nums">{cell(row, "Cost") || "—"}</td>
        <td className="px-2 py-2 text-right tabular-nums">{cell(row, "Selling") || "—"}</td>
        <td className={cn("px-2 py-2 text-right tabular-nums", margin !== null && margin < 0 && "text-destructive")}>
          {margin === null ? "—" : formatNumber(margin, 2)}
        </td>
        <td className={cn("px-2 py-2 text-right tabular-nums", stock !== null && stock < 0 && "text-destructive")}>
          {stock === null ? "—" : formatNumber(stock, 2)}
        </td>
        <td className="px-2 py-2">
          {isMulti ? (
            <Badge variant="secondary">Multi · {kids.length + 1}</Badge>
          ) : (
            <Badge variant="outline">Single</Badge>
          )}
        </td>
      </tr>
      {kids.map((kid) => {
        const kidBarcode = cell(kid, "Item Barcode");
        const kidStock = rowNumber(kid, "Stock");
        const kidMargin = rowNumber(kid, "Margin%");
        const kidInactive = cell(kid, "Is Active") === "false";
        return (
          <tr
            key={kidBarcode}
            className={cn(
              "cursor-pointer border-b border-border/50 bg-muted/20 transition-colors hover:bg-muted/50",
              kidInactive && "opacity-60",
            )}
            onClick={() => onOpen(kidBarcode)}
          >
            <td className="max-w-[320px] py-1.5 pr-3 pl-8">
              <span className="block truncate text-xs text-muted-foreground" title={cell(kid, "Item Name")}>
                ↳ {cell(kid, "Unit") || "PCS"} · {cell(kid, "Item Name") || "—"}
              </span>
            </td>
            <td className="px-2 py-1.5 font-mono text-xs text-muted-foreground">{kidBarcode}</td>
            <td className="px-2 py-1.5 text-xs text-muted-foreground">{cell(kid, "Item No") || "—"}</td>
            <td className="px-2 py-1.5 text-xs">{cell(kid, "Unit") || "PCS"}</td>
            <td className="px-2 py-1.5 text-right text-xs tabular-nums">{cell(kid, "CF") || "1"}</td>
            <td className="px-2 py-1.5 text-right text-xs tabular-nums">{cell(kid, "Cost") || "—"}</td>
            <td className="px-2 py-1.5 text-right text-xs tabular-nums">{cell(kid, "Selling") || "—"}</td>
            <td className={cn("px-2 py-1.5 text-right text-xs tabular-nums", kidMargin !== null && kidMargin < 0 && "text-destructive")}>
              {kidMargin === null ? "—" : formatNumber(kidMargin, 2)}
            </td>
            <td className={cn("px-2 py-1.5 text-right text-xs tabular-nums", kidStock !== null && kidStock < 0 && "text-destructive")}>
              {kidStock === null ? "—" : formatNumber(kidStock, 2)}
            </td>
            <td className="px-2 py-1.5">
              <Badge variant="outline" className="text-[10px] text-muted-foreground">Child</Badge>
            </td>
          </tr>
        );
      })}
    </>
  );
}
