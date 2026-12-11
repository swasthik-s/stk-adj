"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Eye,
  FileSpreadsheet,
  Folder,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import {
  NoDataNotice,
  NumberCell,
  consumeManualEntry,
  TextCell,
  formatDateTime,
  openModule,
  usePaged,
  type ParsedTable,
} from "@/components/catalogue-shared";
import { ManualItemDialog } from "@/components/manual-item-dialog";
import { BusyButton, Field, FileDrop, Notice, SectionCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { ImageFixDialog } from "@/components/image-fix-dialog";
import { ProductDetailDialog } from "@/components/product-detail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadBlob, errorMessage, saveBlob } from "@/lib/api";
import { analyzeCatalogue } from "@/lib/catalogue/analytics";
import { downloadCsv } from "@/lib/catalogue/csv";
import {
  FIELD_LABELS,
  FIELD_ORDER,
  REQUIRED_FIELDS,
  buildItems,
  detectCompetitors,
  detectMapping,
  type CompetitorColumn,
  type FieldKey,
  type Mapping,
} from "@/lib/catalogue/import-map";
import { calcMarginPct, formatMoney } from "@/lib/catalogue/retail-math";
import {
  bulkUpdate,
  clearCatalogue,
  importItems,
  removeItem,
  updateItem,
  useCatalogueStore,
} from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";
import { uploadWithProgress } from "@/lib/local-upload";

const NONE = "__none__";

type ImageCandidate = {
  imageUrl: string;
  productName: string;
  brand: string;
  quantity: string;
  barcode: string;
  source: string;
  confidence: number;
  reasons: string[];
};

type NoticeState = { tone: "info" | "success" | "warning" | "error"; text: string };

/** One figure in the compact status strip above the grid. */
function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
      {note ? <span className="text-[11px] text-muted-foreground">{note}</span> : null}
    </span>
  );
}

export default function CatalogueWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const settings = store.settings;

  const [parsed, setParsed] = useState<ParsedTable | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [competitors, setCompetitors] = useState<CompetitorColumn[]>([]);
  const [mode, setMode] = useState<"replace" | "merge">("replace");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<NoticeState | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("ALL");
  const [supplier, setSupplier] = useState("ALL");
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkField, setBulkField] = useState("price");
  const [bulkMode, setBulkMode] = useState("set");
  const [bulkValue, setBulkValue] = useState("");
  const [imageItem, setImageItem] = useState<Item | null>(null);
  const [detailItem, setDetailItem] = useState<Item | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Any screen can ask for the manual entry form.
  useEffect(() => {
    function handleManualEntry() {
      consumeManualEntry();
      setManualOpen(true);
    }
    window.addEventListener("stk:manual-entry", handleManualEntry);
    if (consumeManualEntry()) setManualOpen(true);
    return () => window.removeEventListener("stk:manual-entry", handleManualEntry);
  }, []);

  // Keyboard, as in the iTrade item master: F9 adds, Ctrl+E edits, Esc clears.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (event.key === "F9") {
        event.preventDefault();
        setManualOpen(true);
        return;
      }
      if (typing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e") {
        const first = items.find((item) => selected.has(item.id));
        if (first) {
          event.preventDefault();
          setDetailItem(first);
        }
        return;
      }
      if (event.key === "Escape" && selected.size > 0) {
        setSelected(new Set());
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [items, selected]);

  const stats = useMemo(
    () =>
      analyzeCatalogue(items, {
        lowCoverDays: settings.lowCoverDays,
        expiryWarningDays: settings.expiryWarningDays,
        requireImage: settings.requireImage,
      }),
    [items, settings.lowCoverDays, settings.expiryWarningDays, settings.requireImage],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) if (item.category.trim()) set.add(item.category.trim());
    return Array.from(set).sort();
  }, [items]);

  const suppliers = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) if (item.supplierName.trim()) set.add(item.supplierName.trim());
    return Array.from(set).sort();
  }, [items]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      const key = item.category.trim();
      if (key) map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [items]);

  const supplierCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      const key = item.supplierName.trim();
      if (key) map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "ALL" && item.category.trim() !== category) return false;
      if (supplier !== "ALL" && item.supplierName.trim() !== supplier) return false;
      if (status === "negative" && item.stock >= 0) return false;
      if (status === "no_cost" && item.cost !== null && item.cost > 0) return false;
      if (status === "no_price" && item.price !== null && item.price > 0) return false;
      if (status === "no_image" && item.imageUrl) return false;
      if (status === "expiring" && (item.expiryDays === null || item.expiryDays > settings.expiryWarningDays)) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        item.barcode.toLowerCase().includes(needle) ||
        item.itemNumber.toLowerCase().includes(needle) ||
        item.brand.toLowerCase().includes(needle)
      );
    });
  }, [items, query, category, supplier, status, settings.expiryWarningDays]);

  const paging = usePaged(filtered, 50);
  const recordStart = filtered.length === 0 ? 0 : (paging.page - 1) * paging.size + 1;
  const recordEnd = Math.min(filtered.length, paging.page * paging.size);

  const requiredReady = REQUIRED_FIELDS.every((field) => Boolean(mapping[field]));

  async function parseFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    setProgress(0);
    setMessage({ tone: "info", text: "Reading the masterlist on this computer…" });
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const { blob } = await uploadWithProgress("/api/catalogue/parse", form, setProgress);
      const table = JSON.parse(await blob.text()) as ParsedTable;
      if (table.headers.length === 0 || table.rows.length === 0) {
        setMessage({ tone: "error", text: "No table rows were found in this file." });
        return;
      }
      setParsed(table);
      setSourceName(file.name);
      setMapping(detectMapping(table.headers));
      setCompetitors(detectCompetitors(table.headers));
      setMessage({
        tone: "success",
        text: `${table.rowCount.toLocaleString()} rows read from ${file.name}. Check the column mapping, then import.`,
      });
    } catch (error) {
      const text = errorMessage(error, "The masterlist could not be read.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
      setPendingFile(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function commitImport() {
    if (!parsed) return;
    const cleaned: Mapping = {};
    for (const [field, header] of Object.entries(mapping)) {
      if (header && header !== NONE) cleaned[field as FieldKey] = header;
    }
    const next = buildItems(parsed.rows, cleaned, competitors);
    if (next.length === 0) {
      setMessage({ tone: "error", text: "No rows had a barcode or a name. Check the mapping." });
      return;
    }
    importItems(next, sourceName || parsed.sheet || "masterlist", mode);
    setParsed(null);
    setShowImport(false);
    setSelected(new Set());
    setMessage({ tone: "success", text: `${next.length.toLocaleString()} items are in the workspace.` });
    toast.success(`${next.length.toLocaleString()} items imported.`);
  }

  function exportCsv() {
    downloadCsv(
      "stk-adj-masterlist.csv",
      [
        "Item Number",
        "Barcode",
        "Item Name",
        "Brand",
        "Category",
        "Supplier",
        "Cost",
        "WAC",
        "Price",
        "GP %",
        "Stock",
        "Outer Stock",
        "PCS per Outer",
        "Pack Size",
        "MOQ",
        "Open PO",
        "Sales 7d",
        "Sales 30d",
        "Sales 90d",
        "Daily Sales",
        "Expiry Days",
        "KVI",
        "Image URL",
        "Competitor Prices",
      ],
      filtered.map((item) => [
        item.itemNumber,
        item.barcode,
        item.name,
        item.brand,
        item.category,
        item.supplierName,
        item.cost,
        item.wac,
        item.price,
        calcMarginPct(item.cost, item.price)?.toFixed(2) ?? "",
        item.stock,
        item.outerStock,
        item.conversionFactor,
        item.packSize,
        item.moq,
        item.openPoQty,
        item.sales7d,
        item.sales30d,
        item.sales90d,
        item.dailySales,
        item.expiryDays,
        item.isKvi ? "Yes" : "No",
        item.imageUrl,
        Object.entries(item.competitorPrices)
          .map(([name, price]) => `${name}: ${price}`)
          .join("; "),
      ]),
    );
  }

  async function exportWorkbook() {
    setBusy(true);
    try {
      const rows = filtered.map((item) => ({
        "Item Number": item.itemNumber,
        Barcode: item.barcode,
        "Item Name": item.name,
        Brand: item.brand,
        Category: item.category,
        Supplier: item.supplierName,
        Cost: item.cost ?? "",
        WAC: item.wac ?? "",
        Price: item.price ?? "",
        "GP %": calcMarginPct(item.cost, item.price)?.toFixed(2) ?? "",
        Stock: item.stock,
        "Outer Stock": item.outerStock,
        "PCS per Outer": item.conversionFactor,
        MOQ: item.moq,
        "Open PO": item.openPoQty,
        "Daily Sales": item.dailySales ?? "",
        "Expiry Days": item.expiryDays ?? "",
        KVI: item.isKvi ? "Yes" : "No",
        "Image URL": item.imageUrl,
      }));
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      const { blob } = await downloadBlob("/api/catalogue/workbook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, columns, filename: "stk-adj-masterlist" }),
      });
      saveBlob(blob, "stk-adj-masterlist.xlsx");
      setMessage({ tone: "success", text: "Workbook saved to this computer." });
    } catch (error) {
      const text = errorMessage(error, "The workbook could not be exported.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  function toggleRow(id: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function applyBulk() {
    const value = Number(bulkValue);
    if (!Number.isFinite(value)) {
      toast.error("Enter a number for the bulk edit.");
      return;
    }
    const patchFor = (current: number | null): number => {
      const base = current ?? 0;
      if (bulkMode === "set") return Math.round(value * 100) / 100;
      if (bulkMode === "add") return Math.round((base + value) * 100) / 100;
      if (bulkMode === "pct_up") return Math.round(base * (1 + value / 100) * 100) / 100;
      return Math.round(base * (1 - value / 100) * 100) / 100;
    };
    const field = bulkField as "price" | "cost" | "stock" | "outerStock" | "dailySales" | "moq" | "openPoQty";
    const updates = items
      .filter((item) => selected.has(item.id))
      .map((item) => ({ id: item.id, patch: { [field]: patchFor(item[field]) } as Partial<Item> }));
    bulkUpdate(updates, `${field} ${bulkMode} ${value}`);
    toast.success(`${updates.length} items updated.`);
    setSelected(new Set());
  }

  async function findImagesForSelection() {
    const targets = items.filter((item) => selected.has(item.id)).slice(0, 12);
    if (targets.length === 0) return;
    setBusy(true);
    let found = 0;
    for (const item of targets) {
      try {
        const params = new URLSearchParams({ barcode: item.barcode, name: item.name });
        const response = await fetch(`/api/catalogue/image?${params.toString()}`, { cache: "no-store" });
        if (!response.ok) continue;
        const data = (await response.json()) as { candidates?: ImageCandidate[] };
        const best = data.candidates?.find((candidate) => candidate.confidence >= 0.9);
        if (!best) continue;
        updateItem(
          item.id,
          { imageUrl: best.imageUrl, imageSource: best.source, imageConfidence: best.confidence },
          "Bulk image fetch",
        );
        found += 1;
      } catch {
        /* skip this item and keep the loop going */
      }
    }
    setBusy(false);
    setSelected(new Set());
    toast.success(`${found} images attached out of ${targets.length} items checked.`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-xs">
        <Stat label="Items" value={stats.skus.toLocaleString()} note={`${stats.categoryCount} categories`} />
        <Stat label="Stock value" value={formatMoney(stats.inventoryValue)} note={`${stats.stockUnits.toLocaleString()} units`} />
        <Stat
          label="Average GP"
          value={stats.avgGp === null ? "—" : `${stats.avgGp.toFixed(1)}%`}
          note={`weighted ${stats.weightedGp?.toFixed(1) ?? "—"}%`}
        />
        <Stat
          label="Needs attention"
          value={stats.attention.toLocaleString()}
          note={`${stats.negativeStock} negative, ${stats.missingCost} no cost`}
        />
        <Stat label="Image coverage" value={`${stats.imageCoverage}%`} note={`${stats.missingImage} missing`} />
      </div>

      {parsed ? (
        <SectionCard
          title="Map the columns"
          description={`${parsed.rowCount.toLocaleString()} rows read from ${sourceName}. Barcodes stay as text, so leading zeros are kept.`}
          actions={
            <>
              <Select value={mode} onValueChange={(value) => setMode(value as "replace" | "merge")}>
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="replace">Replace workspace</SelectItem>
                  <SelectItem value="merge">Merge by barcode</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="ghost" size="sm" onClick={() => setParsed(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={!requiredReady} onClick={commitImport}>
                Import {parsed.rows.length.toLocaleString()} rows
              </Button>
            </>
          }
        >
          {!requiredReady ? <Notice tone="warning">Map a barcode column and an item name column to continue.</Notice> : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FIELD_ORDER.map((field) => (
              <Field key={field} label={FIELD_LABELS[field] + (REQUIRED_FIELDS.includes(field) ? " *" : "")}>
                <Select
                  value={mapping[field] ?? NONE}
                  onValueChange={(value) =>
                    setMapping((current) => ({ ...current, [field]: value === NONE ? undefined : value }))
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not in this file</SelectItem>
                    {parsed.headers.map((header) => (
                      <SelectItem key={header} value={header}>
                        {header}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ))}
          </div>
          {competitors.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Competitor price columns</p>
              <div className="flex flex-wrap gap-2">
                {competitors.map((column) => (
                  <Badge key={column.header} variant="secondary">
                    {column.competitor} · {column.header}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Header row {parsed.headerRow} · {parsed.headers.length} columns
            {parsed.truncated ? " · the file is large, only the first 100,000 rows were read" : ""}
          </p>
        </SectionCard>
      ) : null}

      {showImport && !parsed ? (
        <SectionCard title="Import the masterlist" description="CSV or Excel. The file is read locally and kept on this machine.">
          <FileDrop
            accept=".csv,.txt,.xlsx,.xls,.xlsm"
            label="Masterlist file"
            hint="CSV or Excel up to 50 MB"
            file={pendingFile}
            onFile={(file) => {
              setPendingFile(file);
              void parseFile(file);
            }}
            disabled={busy}
          />
          {busy ? <Progress value={progress} /> : null}
          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        </SectionCard>
      ) : null}

      <SectionCard
        title="Item master"
        description="Search, correct and value the catalogue. Every edit is written to the audit trail."
      >
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-2">
          <>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.txt,.xlsx,.xls,.xlsm"
              className="hidden"
              onChange={(event) => void parseFile(event.target.files?.[0] ?? null)}
            />
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={busy}>
              <Upload />
              Import
            </Button>
            <Button size="sm" onClick={() => setManualOpen(true)} title="Add an item by hand (F9)">
              <Plus />
              Add item
            </Button>
            <Button variant="outline" size="sm" disabled={filtered.length === 0} onClick={exportCsv}>
              <Download />
              CSV
            </Button>
            <BusyButton variant="outline" size="sm" busy={busy} disabled={filtered.length === 0} onClick={exportWorkbook}>
              <FileSpreadsheet />
              Excel
            </BusyButton>
            <Button
              variant="ghost"
              size="sm"
              disabled={items.length === 0}
              onClick={() => {
                clearCatalogue();
                setSelected(new Set());
                setShowImport(false);
                toast.success("Workspace cleared.");
              }}
            >
              <Trash2 />
              Clear
            </Button>
          </>
          <span className="ml-auto hidden text-[11px] text-muted-foreground lg:inline">
            F9 adds an item · Ctrl+E opens the selected one
          </span>
        </div>
        {items.length === 0 ? (
          <NoDataNotice />
        ) : (
          <div className="grid min-w-0 gap-3 md:grid-cols-[176px_minmax(0,1fr)]">
            <aside className="min-w-0 self-start rounded-lg border border-border bg-muted/20 p-1.5 md:sticky md:top-0">
              <p className="px-1.5 pt-0.5 pb-1 text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                Groups
              </p>
              <div className="max-h-[340px] space-y-0.5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => setCategory("ALL")}
                  aria-pressed={category === "ALL"}
                  className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs transition-colors ${
                    category === "ALL" ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  <Folder className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">All items</span>
                  <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{items.length.toLocaleString()}</span>
                </button>
                {Array.from(categoryCounts.keys())
                  .sort((a, b) => a.localeCompare(b))
                  .map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setCategory(name)}
                      aria-pressed={category === name}
                      title={name}
                      className={`flex w-full items-center gap-1.5 rounded py-1 pr-1.5 pl-4 text-left text-xs transition-colors ${
                        category === name ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                        {(categoryCounts.get(name) ?? 0).toLocaleString()}
                      </span>
                    </button>
                  ))}
              </div>
              {suppliers.length > 0 ? (
                <>
                  <p className="border-t border-border px-1.5 pt-1.5 pb-1 text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                    Suppliers
                  </p>
                  <div className="max-h-[200px] space-y-0.5 overflow-y-auto">
                    {suppliers.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setSupplier(supplier === name ? "ALL" : name)}
                        aria-pressed={supplier === name}
                        title={name}
                        className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs transition-colors ${
                          supplier === name ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">{name}</span>
                        <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                          {(supplierCounts.get(name) ?? 0).toLocaleString()}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </aside>

            <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search name, barcode, item number or brand"
                  className="h-8 pl-8"
                />
              </div>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-8 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All categories</SelectItem>
                  {categories.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {entry}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={supplier} onValueChange={setSupplier}>
                <SelectTrigger className="h-8 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All suppliers</SelectItem>
                  {suppliers.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {entry}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-8 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All items</SelectItem>
                  <SelectItem value="negative">Negative stock</SelectItem>
                  <SelectItem value="no_cost">Missing cost</SelectItem>
                  <SelectItem value="no_price">Missing price</SelectItem>
                  <SelectItem value="no_image">Missing image</SelectItem>
                  <SelectItem value="expiring">Near expiry</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary/40 p-2">
                <span className="text-xs font-medium">{selected.size} selected</span>
                <Select value={bulkField} onValueChange={setBulkField}>
                  <SelectTrigger className="h-8 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="price">Selling price</SelectItem>
                    <SelectItem value="cost">Unit cost</SelectItem>
                    <SelectItem value="stock">PCS stock</SelectItem>
                    <SelectItem value="outerStock">Outer stock</SelectItem>
                    <SelectItem value="dailySales">Daily sales</SelectItem>
                    <SelectItem value="moq">MOQ</SelectItem>
                    <SelectItem value="openPoQty">Open PO</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={bulkMode} onValueChange={setBulkMode}>
                  <SelectTrigger className="h-8 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="set">Set to</SelectItem>
                    <SelectItem value="add">Add</SelectItem>
                    <SelectItem value="pct_up">Increase %</SelectItem>
                    <SelectItem value="pct_down">Decrease %</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  value={bulkValue}
                  onChange={(event) => setBulkValue(event.target.value)}
                  inputMode="decimal"
                  className="h-8 w-24"
                  aria-label="Bulk edit value"
                />
                <Button size="sm" onClick={applyBulk}>
                  Apply
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
                <Button variant="outline" size="sm" onClick={() => void findImagesForSelection()} disabled={busy}>
                  <ImageIcon />
                  Find images
                </Button>
              </div>
            ) : null}

            {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

            <div className="min-w-0 overflow-x-auto rounded-lg border border-border">
              <Table className="min-w-[1420px] text-xs">
                <TableHeader className="sticky top-0 z-10 bg-card [&_th]:h-8 [&_th]:text-[11px]">
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select this page"
                        checked={paging.paged.length > 0 && paging.paged.every((item) => selected.has(item.id))}
                        onCheckedChange={(checked) => {
                          setSelected((current) => {
                            const next = new Set(current);
                            for (const item of paging.paged) {
                              if (checked) next.add(item.id);
                              else next.delete(item.id);
                            }
                            return next;
                          });
                        }}
                      />
                    </TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Item No</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">WAC</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">GP %</TableHead>
                    <TableHead className="text-right">Outer</TableHead>
                    <TableHead className="text-right">Daily</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead>Image</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paging.paged.map((item) => {
                    const gp = calcMarginPct(item.cost, item.price);
                    return (
                      <TableRow key={item.id} data-state={selected.has(item.id) ? "selected" : undefined}>
                        <TableCell>
                          <Checkbox
                            aria-label={`Select ${item.name}`}
                            checked={selected.has(item.id)}
                            onCheckedChange={(checked) => toggleRow(item.id, Boolean(checked))}
                          />
                        </TableCell>
                        <TableCell className="max-w-[280px]">
                          <div className="min-w-0">
                            <TextCell
                              ariaLabel={`Name of ${item.name}`}
                              value={item.name}
                              onChange={(value) => updateItem(item.id, { name: value }, "Renamed item")}
                              className="font-medium"
                            />
                            <span className="block truncate px-2 text-[11px] text-muted-foreground tabular-nums">
                              {item.barcode || "No barcode"}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <TextCell
                            ariaLabel={`Item number of ${item.name}`}
                            value={item.itemNumber}
                            onChange={(value) => updateItem(item.id, { itemNumber: value }, "Changed item number")}
                            className="w-28 text-xs tabular-nums"
                          />
                        </TableCell>
                        <TableCell>
                          <TextCell
                            ariaLabel={`Category of ${item.name}`}
                            value={item.category}
                            onChange={(value) => updateItem(item.id, { category: value }, "Changed category")}
                          />
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">{item.baseUnit}</TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Stock of ${item.name}`}
                            value={item.stock}
                            onChange={(value) => updateItem(item.id, { stock: value ?? 0 }, "Changed stock")}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Cost of ${item.name}`}
                            value={item.cost}
                            onChange={(value) => updateItem(item.id, { cost: value }, "Changed cost")}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`WAC of ${item.name}`}
                            value={item.wac}
                            onChange={(value) => updateItem(item.id, { wac: value }, "Changed WAC")}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Price of ${item.name}`}
                            value={item.price}
                            onChange={(value) => updateItem(item.id, { price: value }, "Changed price")}
                          />
                        </TableCell>
                        <TableCell className={`text-right text-sm tabular-nums ${gp !== null && gp < 0 ? "text-destructive" : ""}`}>
                          {gp === null ? "—" : `${gp.toFixed(1)}%`}
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Outer stock of ${item.name}`}
                            value={item.outerStock}
                            onChange={(value) => updateItem(item.id, { outerStock: value ?? 0 }, "Changed outer stock")}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <NumberCell
                            ariaLabel={`Daily sales of ${item.name}`}
                            value={item.dailySales}
                            onChange={(value) => updateItem(item.id, { dailySales: value }, "Changed daily sales")}
                          />
                        </TableCell>
                        <TableCell>
                          <TextCell
                            ariaLabel={`Supplier of ${item.name}`}
                            value={item.supplierName}
                            onChange={(value) => updateItem(item.id, { supplierName: value }, "Changed supplier")}
                          />
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Open details for ${item.name}`}
                            title="Open details (Ctrl+E)"
                            onClick={() => setDetailItem(item)}
                          >
                            <Eye />
                          </Button>
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="icon-sm" aria-label={`Find image for ${item.name}`} onClick={() => setImageItem(item)}>
                            {item.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={item.imageUrl} alt="" className="size-6 rounded object-cover" />
                            ) : (
                              <ImageIcon />
                            )}
                          </Button>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${item.name}`}
                            onClick={() => removeItem(item.id)}
                          >
                            <Trash2 />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-1.5">
              <span className="text-xs text-muted-foreground tabular-nums">
                Record {recordStart.toLocaleString()}–{recordEnd.toLocaleString()} of {filtered.length.toLocaleString()}
                {selected.size > 0 ? ` · ${selected.size} selected` : ""}
              </span>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon-sm" aria-label="First page" disabled={paging.page <= 1} onClick={() => paging.setPage(1)}>
                  <ChevronsLeft />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Previous page"
                  disabled={paging.page <= 1}
                  onClick={() => paging.setPage(paging.page - 1)}
                >
                  <ChevronLeft />
                </Button>
                <span className="px-1 text-xs text-muted-foreground tabular-nums">
                  Page {paging.page} of {paging.pageCount}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Next page"
                  disabled={paging.page >= paging.pageCount}
                  onClick={() => paging.setPage(paging.page + 1)}
                >
                  <ChevronRight />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Last page"
                  disabled={paging.page >= paging.pageCount}
                  onClick={() => paging.setPage(paging.pageCount)}
                >
                  <ChevronsRight />
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {store.sourceName ? `Source: ${store.sourceName}` : "Manual items"}
              {store.importedAt ? ` · imported ${formatDateTime(store.importedAt)}` : ""}
              {paging.total === 0 ? " · no item matches these filters" : ""}
            </p>
            </div>
          </div>
        )}
      </SectionCard>

      <ManualItemDialog open={manualOpen} onOpenChange={setManualOpen} />
      <ImageFixDialog item={imageItem} onClose={() => setImageItem(null)} />
      <ProductDetailDialog item={detailItem} onClose={() => setDetailItem(null)} />

      {items.length === 0 ? (
        <SectionCard title="What the workspace unlocks" description="The same item list powers every module.">
          <div className="flex flex-wrap gap-2">
            {[
              ["repricer", "Repricer"],
              ["risk", "Risk analyser"],
              ["orders", "Order creator"],
              ["promotions", "Promotion hub"],
              ["fixer", "Item fixer"],
              ["reports", "Reports"],
            ].map(([id, label]) => (
              <Button key={id} variant="outline" size="sm" onClick={() => openModule(id)}>
                {label}
              </Button>
            ))}
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}
