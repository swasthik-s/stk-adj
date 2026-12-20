"use client";

import { useMemo, useState } from "react";
import { BookOpen, Check, ChevronDown, CircleHelp, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { LABEL_SIZES, LABEL_SIZES_BY_CATEGORY, getLabelSize, labelSizeDetail } from "@/lib/label-sizes";
import type { LabelSize } from "@/lib/label-sizes";
import { ZPL_COMMANDS } from "@/lib/zpl-commands";
import { cn } from "@/lib/utils";

export const MIN_INCHES = 0.25;
export const MAX_WIDTH_IN = 12;
export const MAX_HEIGHT_IN = 40;

export function formatInches(value: number) {
  return String(Math.round(value * 100) / 100);
}

export function customLabel(widthIn: number, heightIn: number) {
  return `Custom ${formatInches(widthIn)} × ${formatInches(heightIn)} in`;
}

export function safeInches(value: string) {
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function clampInches(value: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(value, min), max) * 100) / 100;
}

export function previewDims(size: { widthIn: number; heightIn: number }, maxWidth: number, maxHeight: number) {
  const ratio = size.widthIn / Math.max(size.heightIn, 0.1);
  let width = maxWidth;
  let height = width / ratio;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }
  return { width: Math.max(5, Math.round(width)), height: Math.max(5, Math.round(height)) };
}

export function SizeShape({ size, dpi }: { size: LabelSize; dpi?: number }) {
  const box = previewDims(size, 104, 68);
  return (
    <div className="space-y-2">
      <div className="grid h-[76px] w-[120px] place-items-center rounded-md border border-border bg-muted/50 p-1.5">
        <div
          className="relative rounded-[2px] border border-black/70 bg-white shadow-sm"
          style={{ width: box.width, height: box.height }}
        >
          <span className="absolute inset-x-1 top-1 h-px bg-black/20" />
          <span className="absolute inset-x-1 bottom-1 h-px bg-black/20" />
        </div>
      </div>
      <div className="space-y-0.5">
        <p className="text-xs font-medium text-foreground">{size.name}</p>
        <p className="text-[11px] text-muted-foreground">{labelSizeDetail(size)}</p>
        {dpi ? (
          <p className="font-mono text-[10px] text-muted-foreground">
            {Math.round(size.widthIn * dpi)} × {Math.round(size.heightIn * dpi)} dots @ {dpi} dpi
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function SizePicker({
  sizeId,
  widthIn,
  heightIn,
  dpi,
  onSelect,
  onCustom,
}: {
  sizeId: string;
  widthIn: number;
  heightIn: number;
  dpi: number;
  onSelect: (id: string) => void;
  onCustom: (widthIn: number, heightIn: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customWidth, setCustomWidth] = useState(() => formatInches(widthIn));
  const [customHeight, setCustomHeight] = useState(() => formatInches(heightIn));
  const label = sizeId === "custom" ? customLabel(widthIn, heightIn) : getLabelSize(sizeId).name;

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? LABEL_SIZES.filter(
          (item) => item.name.toLowerCase().includes(needle) || item.category.toLowerCase().includes(needle) || item.id.includes(needle),
        )
      : LABEL_SIZES;
    return Object.entries(LABEL_SIZES_BY_CATEGORY)
      .map(([category, items]) => ({ category, items: items.filter((item) => matches.includes(item)) }))
      .filter((group) => group.items.length > 0);
  }, [query]);

  const total = groups.reduce((count, group) => count + group.items.length, 0);
  const trigger = previewDims({ widthIn, heightIn }, 20, 14);

  return (
    <div className="relative shrink-0">
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          if (!open) {
            setCustomWidth(formatInches(widthIn));
            setCustomHeight(formatInches(heightIn));
          }
          setOpen((value) => !value);
        }}
        className="h-8 w-[188px] justify-between gap-2 px-2 font-normal"
        aria-expanded={open}
        title="Label size"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="shrink-0 rounded-[2px] border border-foreground/40 bg-foreground/5"
            style={{ width: trigger.width, height: trigger.height }}
          />
          <span className="truncate text-xs font-medium">{label}</span>
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </Button>
      {open ? (
        <>
          <button
            type="button"
            aria-label="Close size picker"
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute z-40 mt-1.5 w-[320px] overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search 200+ sizes…"
                className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
            </div>
            <TooltipProvider delayDuration={120}>
              <div className="max-h-72 overflow-y-auto p-1">
                {groups.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted-foreground">No label size matches “{query}”.</p>
                ) : null}
                {groups.map((group) => (
                  <div key={group.category} className="py-1">
                    <p className="px-2 py-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                      {group.category}
                    </p>
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className={cn(
                          "flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-accent",
                          item.id === sizeId && "bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelect(item.id);
                            setOpen(false);
                            setQuery("");
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left text-sm"
                        >
                          <span className="truncate">{item.name}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            {labelSizeDetail(item)}
                            {item.id === sizeId ? <Check className="size-3.5" /> : null}
                          </span>
                        </button>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Preview ${item.name}`}
                              className="grid size-5 shrink-0 place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                            >
                              <CircleHelp className="size-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="right" align="start" className="w-auto whitespace-normal p-2">
                            <SizeShape size={item} dpi={dpi} />
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </TooltipProvider>
            <form
              className="space-y-1.5 border-t border-border p-2"
              onSubmit={(event) => {
                event.preventDefault();
                const width = safeInches(customWidth);
                const height = safeInches(customHeight);
                if (width < MIN_INCHES || height < MIN_INCHES) {
                  toast.error(`Enter a width and height of at least ${MIN_INCHES} in`);
                  return;
                }
                onCustom(clampInches(width, MIN_INCHES, MAX_WIDTH_IN), clampInches(height, MIN_INCHES, MAX_HEIGHT_IN));
                setOpen(false);
              }}
            >
              <p className="px-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                Custom size (inches)
              </p>
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Custom label width in inches"
                  type="number"
                  inputMode="decimal"
                  step={0.05}
                  min={MIN_INCHES}
                  max={MAX_WIDTH_IN}
                  value={customWidth}
                  onChange={(event) => setCustomWidth(event.target.value)}
                  className="h-7 min-w-0 text-xs tabular-nums"
                />
                <span className="text-xs text-muted-foreground">×</span>
                <Input
                  aria-label="Custom label height in inches"
                  type="number"
                  inputMode="decimal"
                  step={0.05}
                  min={MIN_INCHES}
                  max={MAX_HEIGHT_IN}
                  value={customHeight}
                  onChange={(event) => setCustomHeight(event.target.value)}
                  className="h-7 min-w-0 text-xs tabular-nums"
                />
                <Button type="submit" size="sm" className="h-7 shrink-0 px-2">
                  Apply
                </Button>
              </div>
              <p className="px-1 text-[10px] text-muted-foreground">
                {Math.round(safeInches(customWidth) * dpi)} × {Math.round(safeInches(customHeight) * dpi)} dots · up to{" "}
                {MAX_WIDTH_IN} × {MAX_HEIGHT_IN} in
              </p>
            </form>
            <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
              {total} of {LABEL_SIZES.length} sizes · hover ? to see the label shape
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function CommandReference() {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? ZPL_COMMANDS.filter(
          (item) =>
            item.cmd.toLowerCase().includes(needle) ||
            item.name.toLowerCase().includes(needle) ||
            item.syntax.toLowerCase().includes(needle) ||
            item.note.toLowerCase().includes(needle),
        )
      : ZPL_COMMANDS;
    return matches.reduce<Record<string, typeof ZPL_COMMANDS>>((acc, item) => {
      (acc[item.group] ??= []).push(item);
      return acc;
    }, {});
  }, [query]);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 px-2" title="ZPL II command reference">
          <BookOpen className="size-3.5" />
          <span className="hidden 2xl:inline">Reference</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>ZPL II command reference</DialogTitle>
          <DialogDescription>
            {ZPL_COMMANDS.length} commands covering label format, positioning, fonts, barcodes, graphics and printer control.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-md border border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search commands, syntax or descriptions"
            className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
        </div>
        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
          {Object.entries(groups).map(([group, items]) => (
            <section key={group} className="space-y-1.5">
              <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">{group}</p>
              {items.map((item) => (
                <div key={item.cmd} className="rounded-md border border-border p-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-mono text-xs font-medium">
                      {item.cmd} <span className="font-sans text-muted-foreground">· {item.name}</span>
                    </p>
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {item.syntax}
                    </code>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.note}</p>
                </div>
              ))}
            </section>
          ))}
          {Object.keys(groups).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No command matches “{query}”.</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
