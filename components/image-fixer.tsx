"use client";

import { useMemo, useState } from "react";
import { Download, ImagePlus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ProductDetailDialog } from "@/components/product-detail";
import { ImageFixDialog } from "@/components/image-fix-dialog";
import { openModule, usePaged } from "@/components/catalogue-shared";
import { EmptyState, Notice, SectionCard, StatCard, BusyButton } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv } from "@/lib/catalogue/csv";
import { updateItem, useCatalogueStore } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";

const LOW_CONFIDENCE = 70;

export default function ImageFixerWorkspace() {
  const store = useCatalogueStore();
  const items = store.items;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "missing" | "low" | "shared">("missing");
  const [fixItem, setFixItem] = useState<Item | null>(null);
  const [detailItem, setDetailItem] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const withImage = useMemo(() => items.filter((item) => item.imageUrl), [items]);
  const missing = useMemo(() => items.filter((item) => !item.imageUrl), [items]);
  const lowConfidence = useMemo(
    () => items.filter((item) => item.imageUrl && (item.imageConfidence ?? 0) < LOW_CONFIDENCE),
    [items],
  );
  const shared = useMemo(() => {
    const seen = new Map<string, number>();
    for (const item of items) if (item.imageUrl) seen.set(item.imageUrl, (seen.get(item.imageUrl) ?? 0) + 1);
    return items.filter((item) => item.imageUrl && (seen.get(item.imageUrl) ?? 0) > 1);
  }, [items]);

  const filtered = useMemo(() => {
    const source = filter === "missing" ? missing : filter === "low" ? lowConfidence : filter === "shared" ? shared : items;
    const needle = query.trim().toLowerCase();
    if (!needle) return source;
    return source.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.barcode.toLowerCase().includes(needle) ||
        item.brand.toLowerCase().includes(needle) ||
        item.category.toLowerCase().includes(needle),
    );
  }, [filter, items, missing, lowConfidence, shared, query]);

  const paging = usePaged(filtered, 40);

  async function fetchMissing() {
    const targets = missing.slice(0, 25);
    if (targets.length === 0) {
      toast.info("Every item already has an image.");
      return;
    }
    setBusy(true);
    setMessage(null);
    let found = 0;
    for (const item of targets) {
      try {
        const params = new URLSearchParams({ barcode: item.barcode, name: item.name });
        const response = await fetch(`/api/catalogue/image?${params.toString()}`, { cache: "no-store" });
        if (!response.ok) continue;
        const data = (await response.json()) as { candidates?: { imageUrl: string; source: string; confidence: number }[] };
        const best = data.candidates?.[0];
        if (!best) continue;
        updateItem(
          item.id,
          { imageUrl: best.imageUrl, imageSource: best.source, imageConfidence: Math.round(best.confidence * 100) },
          "Bulk image fetch",
        );
        found += 1;
      } catch {
        continue;
      }
    }
    setBusy(false);
    setMessage(`Checked ${targets.length} items and attached ${found} images. Check each image before you use it.`);
    toast.success(`${found} images attached.`);
  }

  function exportReport() {
    downloadCsv(
      "stk-adj-image-report.csv",
      ["Item Number", "Barcode", "Item Name", "Category", "Image URL", "Source", "Confidence", "Issue"],
      items.map((item) => [
        item.itemNumber,
        item.barcode,
        item.name,
        item.category,
        item.imageUrl,
        item.imageSource,
        item.imageConfidence ?? "",
        !item.imageUrl
          ? "missing"
          : (item.imageConfidence ?? 0) < LOW_CONFIDENCE
            ? "low confidence"
            : shared.some((entry) => entry.imageUrl === item.imageUrl)
              ? "shared image"
              : "",
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="With image" value={withImage.length.toLocaleString()} note={`${items.length === 0 ? 0 : Math.round((withImage.length / items.length) * 100)}% of the catalogue`} />
        <StatCard label="Missing image" value={missing.length.toLocaleString()} note="Blocks shelf and label work" />
        <StatCard label={`Below ${LOW_CONFIDENCE}% match`} value={lowConfidence.length.toLocaleString()} note="Check the pack by eye" />
        <StatCard label="Shared images" value={shared.length.toLocaleString()} note="Two or more items use one picture" />
      </div>

      <SectionCard
        title="Image fixer"
        description="Find the right pack shot for every item: search the web, look up the barcode, or paste a link. Every change is written to the audit trail."
        actions={
          <>
            <BusyButton variant="outline" size="sm" busy={busy} disabled={missing.length === 0} onClick={() => void fetchMissing()}>
              <ImagePlus />
              Find missing ({Math.min(25, missing.length)})
            </BusyButton>
            <Button variant="outline" size="sm" disabled={items.length === 0} onClick={exportReport}>
              <Download />
              Image report
            </Button>
            <Button variant="ghost" size="sm" onClick={() => openModule("catalogue")}>
              Item master
            </Button>
          </>
        }
      >
        {items.length === 0 ? (
          <EmptyState>
            Import the masterlist first. Then fix the product images here.
            <span className="mt-2 block">
              <Button size="sm" onClick={() => openModule("catalogue")}>
                Open Item master
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, barcode, brand or category" className="h-8 pl-8" />
              </div>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ["missing", `Missing (${missing.length})`],
                    ["low", `Low match (${lowConfidence.length})`],
                    ["shared", `Shared (${shared.length})`],
                    ["all", `All (${items.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <Button key={id} size="sm" variant={filter === id ? "default" : "outline"} onClick={() => setFilter(id)}>
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            {message ? <Notice tone="info">{message}</Notice> : null}

            {filtered.length === 0 ? (
              <EmptyState>No item in this view. Change the filter or the search.</EmptyState>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-14">Image</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead className="text-right">Match</TableHead>
                      <TableHead className="w-56" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paging.paged.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.imageUrl} alt="" className="size-9 rounded border border-border bg-white object-contain" />
                          ) : (
                            <span className="grid size-9 place-items-center rounded border border-dashed border-border text-[10px] text-muted-foreground">
                              none
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[260px]">
                          <button type="button" className="block max-w-full truncate text-left text-xs font-medium hover:underline" onClick={() => setDetailItem(item)}>
                            {item.name}
                          </button>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {item.barcode}
                            {item.brand ? ` · ${item.brand}` : ""}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs">{item.category || "—"}</TableCell>
                        <TableCell className="max-w-[180px] truncate text-xs text-muted-foreground">{item.imageSource || "—"}</TableCell>
                        <TableCell className="text-right">
                          {item.imageConfidence === null ? (
                            <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            <Badge variant={item.imageConfidence >= LOW_CONFIDENCE ? "secondary" : "outline"}>
                              {Math.round(item.imageConfidence)}%
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button size="xs" variant="outline" onClick={() => setFixItem(item)}>
                              <ImagePlus />
                              {item.imageUrl ? "Fix image" : "Add image"}
                            </Button>
                            {item.imageUrl ? (
                              <Button
                                size="xs"
                                variant="ghost"
                                aria-label={`Clear image of ${item.name}`}
                                onClick={() => {
                                  updateItem(item.id, { imageUrl: "", imageSource: "", imageConfidence: null }, "Image cleared");
                                  toast.success("Image cleared.");
                                }}
                              >
                                <Trash2 />
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {paging.total} item{paging.total === 1 ? "" : "s"}
                  </span>
                  {paging.pageCount > 1 ? (
                    <span className="flex items-center gap-2">
                      <Button size="xs" variant="outline" disabled={paging.page === 0} onClick={() => paging.setPage(paging.page - 1)}>
                        Previous
                      </Button>
                      Page {paging.page + 1} of {paging.pageCount}
                      <Button size="xs" variant="outline" disabled={paging.page >= paging.pageCount - 1} onClick={() => paging.setPage(paging.page + 1)}>
                        Next
                      </Button>
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </>
        )}
      </SectionCard>

      <ImageFixDialog item={fixItem} onClose={() => setFixItem(null)} />
      <ProductDetailDialog item={detailItem} onClose={() => setDetailItem(null)} />
    </div>
  );
}
