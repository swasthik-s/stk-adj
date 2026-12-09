"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ApprovalStatus, RiskSeverity } from "@/lib/catalogue/types";

export type ParsedTable = {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
  truncated: boolean;
  sheet: string;
  headerRow: number;
};

/** Lets any screen jump to another module without prop drilling. */
export function openModule(id: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("stk:open-module", { detail: id }));
}

export function usePaged<T>(rows: T[], size = 25) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pageCount);
  return {
    page: current,
    pageCount,
    total: rows.length,
    size,
    paged: rows.slice((current - 1) * size, current * size),
    setPage,
  };
}

export function Pager({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
      <span className="tabular-nums">
        Page {page} of {pageCount} · {total.toLocaleString()} rows
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Next page"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

export function NumberCell({
  value,
  onChange,
  ariaLabel,
  className,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      aria-label={ariaLabel}
      inputMode="decimal"
      value={text ?? (value === null || value === undefined ? "" : String(value))}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const parsed = next.trim() === "" ? null : Number(next.replace(",", "."));
        if (parsed === null || Number.isFinite(parsed)) onChange(parsed);
      }}
      onBlur={() => setText(null)}
      className={cn("h-8 w-24 border-transparent bg-transparent text-right tabular-nums shadow-none hover:border-border", className)}
    />
  );
}

export function TextCell({
  value,
  onChange,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      aria-label={ariaLabel}
      value={text ?? value}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        if (text !== null && text !== value) onChange(text);
        setText(null);
      }}
      className={cn("h-8 border-transparent bg-transparent shadow-none hover:border-border", className)}
    />
  );
}

export function SeverityBadge({ severity }: { severity: RiskSeverity }) {
  const variant = severity === "Critical" ? "destructive" : severity === "High" ? "outline" : "secondary";
  return <Badge variant={variant}>{severity}</Badge>;
}

export function StatusBadge({ status }: { status: ApprovalStatus }) {
  return (
    <Badge variant={status === "Approved" ? "default" : status === "Rejected" ? "destructive" : "secondary"}>
      {status}
    </Badge>
  );
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function percent(value: number | null, digits = 1): string {
  return value === null ? "—" : `${value.toFixed(digits)}%`;
}
