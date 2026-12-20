"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/** The rotating ring with the STK mark in the centre. */
export function LoaderRing({ className }: { className?: string }) {
  return (
    <div className={cn("relative grid size-16 place-items-center", className)} aria-hidden>
      <span className="absolute inset-0 animate-spin rounded-full border-2 border-muted [border-top-color:var(--primary)] [animation-duration:0.9s]" />
      <span className="absolute inset-1.5 animate-pulse rounded-full bg-primary/10" />
      <span className="relative grid size-9 place-items-center rounded-xl bg-primary text-[11px] font-bold tracking-tight text-primary-foreground shadow-sm">
        STK
      </span>
    </div>
  );
}

/**
 * Full-screen loading view. A small ring turns while the line under it tells
 * what is loading. When several messages are given, they take turns so the
 * user sees progress on a slow start.
 */
export function AppLoader({
  title = "STK-ADJ ERP",
  messages = ["Starting local service…", "Checking database…", "Loading your workspace…"],
  compact = false,
}: {
  title?: string;
  messages?: string[];
  compact?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const lines = messages.length ? messages : ["Loading…"];
  const key = lines.join("|");

  useEffect(() => {
    if (lines.length < 2) return;
    const timer = setInterval(() => {
      setIndex((value) => (value + 1) % lines.length);
    }, 1400);
    return () => clearInterval(timer);
    // Restart the cycle when the message list changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const line = lines[index % lines.length];

  if (compact) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderRing className="size-9" />
        <span key={line} className="animate-in fade-in-0 duration-300">
          {line}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative flex h-screen w-full flex-col items-center justify-center overflow-hidden bg-background px-6 text-center"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60 [background:radial-gradient(600px_circle_at_50%_35%,color-mix(in_oklab,var(--primary)_12%,transparent),transparent_70%)]"
      />
      <div className="relative flex flex-col items-center gap-5">
        <LoaderRing className="size-20" />
        <div className="space-y-1.5">
          <div className="text-lg font-semibold tracking-tight">{title}</div>
          <div key={line} className="h-5 text-sm text-muted-foreground animate-in fade-in-0 slide-in-from-bottom-1 duration-300">
            {line}
          </div>
        </div>
        <div className="h-1 w-48 overflow-hidden rounded-full bg-muted">
          <span className="block h-full w-1/3 animate-[loader-slide_1.4s_ease-in-out_infinite] rounded-full bg-primary" />
        </div>
      </div>
      <div className="absolute bottom-5 text-[11px] tracking-wide text-muted-foreground/70">
        Stox inventory operations
      </div>
    </div>
  );
}
