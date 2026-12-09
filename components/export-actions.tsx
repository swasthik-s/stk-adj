"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type ExportOption = { value: string; label: string; hint?: string };

/** Download button with one item per file format. Nothing downloads by itself. */
export function DownloadMenu({
  options,
  busy,
  onSelect,
  label = "Download",
}: {
  options: ExportOption[];
  busy?: boolean;
  onSelect: (value: string) => void;
  label?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy || options.length === 0}>
          <Download />
          {label}
          <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Download as</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            className="flex-col items-start gap-0.5"
            onSelect={() => onSelect(option.value)}
          >
            <span className="w-full truncate">{option.label}</span>
            {option.hint ? (
              <span className="w-full truncate text-xs text-muted-foreground">{option.hint}</span>
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function rowsToTsv(columns: string[], rows: Array<Record<string, unknown>>): string {
  const cell = (value: unknown) =>
    String(value ?? "")
      .replace(/\r?\n/g, " ")
      .replace(/\t/g, " ");
  return [columns.join("\t"), ...rows.map((row) => columns.map((column) => cell(row[column])).join("\t"))].join(
    "\n",
  );
}

/** Copies the visible table as tab-separated text, ready to paste into Excel. */
export function CopyButton({
  columns,
  rows,
  label = "Copy",
}: {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(rowsToTsv(columns, rows));
      setCopied(true);
      toast.success("Table copied. Paste it into Excel or a text editor.");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Copy failed. Select the cells and press Ctrl+C.");
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={copy} disabled={rows.length === 0}>
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : label}
    </Button>
  );
}
