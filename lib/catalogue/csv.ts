"use client";

import { saveBlob } from "@/lib/api";

type Cell = string | number | null | undefined;

/** Builds a CSV in the browser and saves it. Nothing is uploaded. */
export function downloadCsv(filename: string, headers: string[], rows: Cell[][]): void {
  const escape = (value: Cell) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const lines = [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))];
  saveBlob(new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" }), filename);
}
