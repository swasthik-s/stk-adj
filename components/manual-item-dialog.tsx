"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, Notice } from "@/components/ui-kit";
import { addItem } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";

type FormKey =
  | "name"
  | "barcode"
  | "itemNumber"
  | "category"
  | "brand"
  | "supplierName"
  | "cost"
  | "price"
  | "stock"
  | "outerStock"
  | "conversionFactor"
  | "packSize"
  | "moq"
  | "openPoQty"
  | "dailySales"
  | "sales30d"
  | "expiryDays";

const BLANK: Record<FormKey, string> = {
  name: "",
  barcode: "",
  itemNumber: "",
  category: "",
  brand: "",
  supplierName: "",
  cost: "",
  price: "",
  stock: "",
  outerStock: "",
  conversionFactor: "",
  packSize: "",
  moq: "",
  openPoQty: "",
  dailySales: "",
  sales30d: "",
  expiryDays: "",
};

const FIELDS: { key: FormKey; label: string; hint?: string }[] = [
  { key: "name", label: "Item name *" },
  { key: "barcode", label: "Barcode" },
  { key: "itemNumber", label: "Item number" },
  { key: "category", label: "Category" },
  { key: "brand", label: "Brand" },
  { key: "supplierName", label: "Supplier" },
  { key: "cost", label: "Unit cost" },
  { key: "price", label: "Selling price" },
  { key: "stock", label: "PCS stock" },
  { key: "outerStock", label: "Outer stock" },
  { key: "conversionFactor", label: "PCS per outer", hint: "Blank starts at 1" },
  { key: "packSize", label: "Pack size", hint: "Blank starts at 1" },
  { key: "moq", label: "MOQ", hint: "Blank starts at 1" },
  { key: "openPoQty", label: "Open PO" },
  { key: "dailySales", label: "Daily sales" },
  { key: "sales30d", label: "Sales 30 days" },
  { key: "expiryDays", label: "Days to expiry" },
];

function readNumber(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (text === "") return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function ManualItemDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [form, setForm] = useState<Record<FormKey, string>>(BLANK);
  const [kvi, setKvi] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set(key: FormKey, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function close() {
    setForm(BLANK);
    setKvi(false);
    setError(null);
    onOpenChange(false);
  }

  function save() {
    const name = form.name.trim();
    if (!name) {
      setError("Enter the item name.");
      return;
    }
    const stock = readNumber(form.stock);
    const outerStock = readNumber(form.outerStock);
    if (stock !== null && stock < 0 && !window.confirm("The stock is below zero. Save it as negative stock?")) {
      return;
    }
    const item: Item = {
      id: `cat-manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      itemNumber: form.itemNumber.trim(),
      barcode: form.barcode.trim(),
      extraBarcodes: [],
      name,
      brand: form.brand.trim(),
      category: form.category.trim(),
      baseUnit: "PCS",
      conversionFactor: readNumber(form.conversionFactor) ?? 1,
      stock: stock ?? 0,
      outerStock: outerStock ?? 0,
      cost: readNumber(form.cost),
      wac: readNumber(form.cost),
      price: readNumber(form.price),
      taxRate: null,
      isKvi: kvi,
      dailySales: readNumber(form.dailySales),
      sales7d: null,
      sales30d: readNumber(form.sales30d),
      sales90d: null,
      packSize: readNumber(form.packSize) ?? 1,
      moq: readNumber(form.moq) ?? 1,
      openPoQty: readNumber(form.openPoQty) ?? 0,
      supplierName: form.supplierName.trim(),
      expiryDays: readNumber(form.expiryDays),
      imageUrl: "",
      imageSource: "Manual entry",
      imageConfidence: null,
      competitorPrices: {},
    };
    addItem(item);
    toast.success(`${name} added to the item master.`);
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Enter one item by hand</DialogTitle>
          <DialogDescription>
            Type the values from the shelf or the invoice. Empty number fields stay empty or start at 0 and 1. The app
            never fills a value for you.
          </DialogDescription>
        </DialogHeader>

        {error ? <Notice tone="error">{error}</Notice> : null}

        <div className="grid max-h-[60vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map((field) => (
            <Field key={field.key} label={field.label} hint={field.hint}>
              <Input
                value={form[field.key]}
                onChange={(event) => set(field.key, event.target.value)}
                inputMode={field.key === "name" || field.key === "barcode" || field.key === "itemNumber" || field.key === "category" || field.key === "brand" || field.key === "supplierName" ? "text" : "decimal"}
                autoComplete="off"
                aria-label={field.label}
                className="h-8"
              />
            </Field>
          ))}
          <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted-foreground">
            <Checkbox checked={kvi} onCheckedChange={(checked) => setKvi(Boolean(checked))} />
            KVI item
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save}>
            <Plus />
            Add item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
