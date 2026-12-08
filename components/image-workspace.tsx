"use client";

import { useState } from "react";
import { ClipboardPaste, Download, Plus, ScanText, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, EmptyState, Field, FileDrop, Notice, SectionCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadBlob, errorMessage, saveBlob, sendJson } from "@/lib/api";
import { uploadPrivateFile } from "@/lib/blob-upload";

type Row = Record<string, string>;

export default function ImageWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState("Only Table");
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [rawText, setRawText] = useState("");
  const [name, setName] = useState("image");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);

  async function pasteFromClipboard() {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/"));
        if (!type) continue;
        const data = await item.getType(type);
        setFile(new File([data], "clipboard-image.png", { type }));
        setMessage({ tone: "info", text: "Clipboard image ready to extract." });
        return;
      }
      setMessage({ tone: "error", text: "No image found in the clipboard." });
    } catch {
      setMessage({
        tone: "error",
        text: "Clipboard access was denied or is unavailable. Use HTTPS and allow clipboard permission.",
      });
    }
  }

  async function analyze() {
    if (!file) return;
    setBusy(true);
    setMessage({ tone: "info", text: "Uploading the image and reconstructing visual rows with local OCR…" });
    try {
      const stored = await uploadPrivateFile(file);
      const data = await sendJson<{ columns: string[]; rows: Row[]; raw_text: string; source_name: string }>(
        "/api/converters/image/blob/analyze",
        { pathname: stored.pathname, mode },
      );
      setColumns(data.columns ?? []);
      setRows((data.rows ?? []).map((row) => normalizeRow(row, data.columns ?? [])));
      setRawText(data.raw_text ?? "");
      setName(data.source_name || "image");
      setMessage({ tone: "success", text: "OCR complete. Review and edit the extracted grid before exporting." });
    } catch (error) {
      const text = errorMessage(error, "OCR failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  function normalizeRow(row: Record<string, unknown>, headers: string[]): Row {
    const output: Row = {};
    for (const header of headers) output[header] = row[header] == null ? "" : String(row[header]);
    return output;
  }

  function updateCell(index: number, column: string, value: string) {
    setRows((current) => current.map((row, position) => (position === index ? { ...row, [column]: value } : row)));
  }

  function addRow() {
    setRows((current) => [...current, Object.fromEntries(columns.map((column) => [column, ""]))]);
  }

  function removeRow(index: number) {
    setRows((current) => current.filter((_, position) => position !== index));
  }

  async function exportData() {
    setBusy(true);
    try {
      const { blob } = await downloadBlob("/api/converters/image/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, columns, raw_text: rawText, filename: name }),
      });
      saveBlob(blob, `${name}-exports.zip`);
      setMessage({ tone: "success", text: "Exported the edited workbook, CSV, tab-separated text and raw OCR text." });
    } catch (error) {
      const text = errorMessage(error, "Export failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Image source"
        description="OCR groups text by vertical position and separates columns using horizontal gaps."
      >
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
          <FileDrop
            accept="image/*"
            label="Image or screenshot"
            hint="PNG, JPG, WebP, BMP, TIFF or GIF"
            file={file}
            onFile={setFile}
            disabled={busy}
          />
          <div className="space-y-3">
            <Field label="Extraction mode">
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Only Table">Only table rows</SelectItem>
                  <SelectItem value="Extract All Data">Extract all data</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Button variant="outline" className="w-full" onClick={pasteFromClipboard}>
              <ClipboardPaste />
              Paste from clipboard
            </Button>
            <BusyButton className="w-full" busy={busy} disabled={!file} onClick={analyze}>
              <ScanText />
              {busy ? "Reading…" : "Extract data"}
            </BusyButton>
          </div>
        </div>
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </SectionCard>

      <SectionCard
        title="Editable extracted data"
        description="Correct any OCR mistakes before exporting."
        actions={
          rows.length > 0 ? (
            <>
              <Badge variant="secondary">
                {rows.length} rows · {columns.length} columns
              </Badge>
              <Button variant="outline" size="sm" onClick={addRow}>
                <Plus />
                Add row
              </Button>
              <BusyButton size="sm" busy={busy} onClick={exportData}>
                <Download />
                Export all
              </BusyButton>
            </>
          ) : null
        }
      >
        {rows.length === 0 ? (
          <EmptyState>Extracted rows will appear here for editing after OCR completes.</EmptyState>
        ) : (
          <ScrollArea className="max-h-[520px] rounded-lg border border-border">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  {columns.map((column) => (
                    <TableHead key={column} className="min-w-[140px]">
                      {column}
                    </TableHead>
                  ))}
                  <TableHead className="w-[60px] text-right">Row</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => (
                  <TableRow key={index}>
                    {columns.map((column) => (
                      <TableCell key={column} className="p-1.5">
                        <Input
                          value={row[column] ?? ""}
                          onChange={(event) => updateCell(index, column, event.target.value)}
                          className="h-8 min-w-[120px] border-transparent bg-transparent shadow-none hover:border-border focus-visible:border-ring"
                        />
                      </TableCell>
                    ))}
                    <TableCell className="p-1.5 text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove row ${index + 1}`}
                        onClick={() => removeRow(index)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        )}
      </SectionCard>
    </div>
  );
}
