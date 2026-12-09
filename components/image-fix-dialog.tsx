"use client";

import { useState } from "react";
import { ExternalLink, Image as ImageIcon, ImagePlus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { EmptyState, Notice } from "@/components/ui-kit";
import { errorMessage, getJson } from "@/lib/api";
import { updateItem } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";
import { cn } from "@/lib/utils";

type WebCandidate = {
  id: string;
  imageUrl: string;
  thumbnailUrl: string;
  title: string;
  sourceUrl: string | null;
  domain: string;
  confidence: number;
  reasons: string[];
};

type BarcodeCandidate = {
  imageUrl: string;
  productName: string;
  brand: string;
  quantity: string;
  source: string;
  confidence: number;
  reasons: string[];
};

type Choice = { imageUrl: string; source: string; confidence: number };

function initialQuery(item: Item): string {
  const brand = (item.brand ?? "").trim();
  const brandNeeded = brand && !item.name.toLowerCase().includes(brand.toLowerCase());
  return [brandNeeded ? brand : "", item.name].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

export function ImageFixDialog({ item, onClose }: { item: Item | null; onClose: () => void }) {
  if (!item) return null;
  return <ImageFixBody key={item.id} item={item} onClose={onClose} />;
}

function ImageFixBody({ item, onClose }: { item: Item; onClose: () => void }) {
  const [query, setQuery] = useState(initialQuery(item));
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<WebCandidate[]>([]);
  const [provider, setProvider] = useState("none");
  const [notes, setNotes] = useState("");
  const [barcodeHit, setBarcodeHit] = useState<BarcodeCandidate | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function searchImages() {
    if (!item) return;
    if (query.trim().length < 2) {
      setError("Type at least two characters to search.");
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: query.trim(), name: item.name, brand: item.brand });
      const data = await getJson<{ provider: string; candidates: WebCandidate[]; notes: string; setup: string }>(
        `/api/catalogue/image-search?${params.toString()}`,
      );
      setCandidates(data.candidates);
      setProvider(data.provider);
      setNotes([data.notes, data.setup].filter(Boolean).join(" "));
      if (data.candidates.length === 0) {
        setError("No images came back. Try adding the brand, size or pack.");
      } else {
        const best = data.candidates[0];
        setChoice({ imageUrl: best.imageUrl, source: `Web image · ${best.domain}`, confidence: best.confidence });
      }
    } catch (cause) {
      setError(errorMessage(cause, "Image search failed."));
      setCandidates([]);
    } finally {
      setSearching(false);
    }
  }

  async function lookupBarcode() {
    if (!item) return;
    const barcode = item.barcode.trim();
    if (!/^[0-9]{6,14}$/.test(barcode)) {
      setError("This item has no usable barcode. Search by description instead.");
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const params = new URLSearchParams({ barcode, name: item.name });
      const data = await getJson<{ candidates: BarcodeCandidate[]; notes: string }>(`/api/catalogue/image?${params.toString()}`);
      const hit = data.candidates[0];
      if (!hit) {
        setError(data.notes || "No product image found for this barcode.");
        setBarcodeHit(null);
        return;
      }
      setBarcodeHit(hit);
      setChoice({ imageUrl: hit.imageUrl, source: hit.source || "Product database", confidence: Math.round(hit.confidence * 100) });
    } catch (cause) {
      setError(errorMessage(cause, "Barcode lookup failed."));
    } finally {
      setSearching(false);
    }
  }

  function usePasted() {
    const url = pasted.trim();
    if (!/^https:\/\//i.test(url)) {
      setError("Paste a full https:// image link.");
      return;
    }
    setError(null);
    setChoice({ imageUrl: url, source: "Manual link", confidence: 100 });
  }

  function save() {
    if (!item || !choice) return;
    updateItem(
      item.id,
      { imageUrl: choice.imageUrl, imageSource: choice.source, imageConfidence: choice.confidence },
      `Image set from ${choice.source}`,
    );
    toast.success("Image saved on the item.");
    onClose();
  }

  function remove() {
    if (!item) return;
    updateItem(item.id, { imageUrl: "", imageSource: "", imageConfidence: null }, "Image removed");
    toast.success("Image removed.");
    onClose();
  }

  const preview = choice?.imageUrl || item.imageUrl || "";

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Fix product image</DialogTitle>
          <DialogDescription>
            {item ? `${item.name}${item.barcode ? ` · ${item.barcode}` : ""}` : ""} — search the web, look up the barcode, or paste an image link.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-[190px_1fr]">
          <aside className="space-y-2">
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border border-border bg-white">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt={item?.name ?? "Product"} className="size-full object-contain p-2" />
              ) : (
                <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                  <ImageIcon className="size-6" />
                  No image yet
                </span>
              )}
            </div>
            <p className="truncate text-[11px] font-medium">{choice ? "Selected image" : item?.imageUrl ? "Current image" : "Preview"}</p>
            <p className="truncate text-[11px] text-muted-foreground">{choice?.source || item?.imageSource || "—"}</p>
            {choice ? <p className="text-[11px] text-muted-foreground">Match confidence {choice.confidence}%</p> : null}
            <Button size="sm" className="w-full" disabled={!choice} onClick={save}>
              <ImagePlus />
              Use this image
            </Button>
            {item?.imageUrl ? (
              <Button size="sm" variant="ghost" className="w-full" onClick={remove}>
                <Trash2 />
                Remove image
              </Button>
            ) : null}
          </aside>

          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void searchImages();
                }}
                placeholder="Describe the product"
                className="h-8 min-w-[200px] flex-1"
              />
              <Button size="sm" disabled={searching} onClick={() => void searchImages()}>
                <Search />
                {searching ? "Searching…" : "Search images"}
              </Button>
              <Button size="sm" variant="outline" disabled={searching} onClick={() => void lookupBarcode()}>
                By barcode
              </Button>
            </div>

            {error ? <Notice tone="warning">{error}</Notice> : null}
            {notes ? <p className="text-[11px] text-muted-foreground">{notes}</p> : null}

            {barcodeHit ? (
              <button
                type="button"
                onClick={() =>
                  setChoice({
                    imageUrl: barcodeHit.imageUrl,
                    source: barcodeHit.source || "Product database",
                    confidence: Math.round(barcodeHit.confidence * 100),
                  })
                }
                className="flex w-full items-center gap-3 rounded-lg border border-border bg-secondary/40 p-2 text-left"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={barcodeHit.imageUrl} alt="" className="size-14 shrink-0 rounded bg-white object-contain" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{barcodeHit.productName || "Barcode match"}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {[barcodeHit.brand, barcodeHit.quantity, barcodeHit.source].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Badge variant="secondary">Use</Badge>
              </button>
            ) : null}

            {candidates.length > 0 ? (
              <>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{candidates.length} candidates</span>
                  <span>{provider === "google" ? "Google image search" : provider === "index" ? "Public image index" : "No provider"}</span>
                </div>
                <ScrollArea className="max-h-[300px]">
                  <div className="grid grid-cols-3 gap-2 pr-2">
                    {candidates.map((candidate) => {
                      const active = choice?.imageUrl === candidate.imageUrl;
                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() =>
                            setChoice({ imageUrl: candidate.imageUrl, source: `Web image · ${candidate.domain}`, confidence: candidate.confidence })
                          }
                          className={cn(
                            "flex flex-col gap-1 rounded-lg border p-1.5 text-left transition-colors",
                            active ? "border-foreground/60 bg-secondary/50" : "border-border hover:border-foreground/30",
                          )}
                          title={candidate.reasons.join(" · ")}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={candidate.thumbnailUrl} alt={candidate.title} loading="lazy" className="h-24 w-full rounded bg-white object-contain" />
                          <span className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
                            <span className="truncate">{candidate.domain}</span>
                            <Badge variant={candidate.confidence >= 70 ? "secondary" : "outline"}>{candidate.confidence}%</Badge>
                          </span>
                          <span className="line-clamp-2 text-[10px] leading-tight">{candidate.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </ScrollArea>
                {candidates.find((candidate) => candidate.imageUrl === choice?.imageUrl)?.sourceUrl ? (
                  <a
                    href={candidates.find((candidate) => candidate.imageUrl === choice?.imageUrl)?.sourceUrl ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium underline"
                  >
                    Open source page
                    <ExternalLink className="size-3" />
                  </a>
                ) : null}
              </>
            ) : !searching && !error ? (
              <EmptyState>Search by description to load candidate pack shots, or look the image up by barcode.</EmptyState>
            ) : null}

            <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
              <Input
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                placeholder="https://…/product.jpg"
                className="h-8 min-w-[200px] flex-1"
              />
              <Button size="sm" variant="outline" disabled={!pasted.trim()} onClick={usePasted}>
                Preview link
              </Button>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
