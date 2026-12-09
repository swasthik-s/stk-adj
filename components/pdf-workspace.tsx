"use client";

import { useState } from "react";
import { FileText, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { DownloadMenu, CopyButton, type ExportOption } from "@/components/export-actions";
import { BusyButton, EmptyState, Field, FileDrop, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadBlob, errorMessage, formatBytes, getJson, saveBlob } from "@/lib/api";
import { uploadWithProgress } from "@/lib/local-upload";

type PdfFile = { name: string; size: number };

type Result = {
  token: string;
  pages: string;
  lines: string;
  ocr: string;
  withheld: boolean;
  filename: string;
  files: PdfFile[];
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

type Details = {
  files?: PdfFile[];
  preview?: { columns?: string[]; rows?: Array<Record<string, unknown>> };
};

export default function PdfWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [onlyData, setOnlyData] = useState(true);
  const [mergeSame, setMergeSame] = useState(true);
  const [prefix, setPrefix] = useState("SML");
  const [dpi, setDpi] = useState("300");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [archive, setArchive] = useState<Blob | null>(null);

  async function process() {
    if (!file) return;
    setBusy(true);
    setResult(null);
    setArchive(null);
    setProgress(0);
    setMessage({ tone: "info", text: "Sending the PDF to the processing service…" });
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("only_data", String(onlyData));
      form.append("merge_same", String(mergeSame));
      form.append("prefix", prefix);
      form.append("dpi", dpi);
      const { blob: zip, headers } = await uploadWithProgress("/api/converters/pdf", form, setProgress);
      setMessage({ tone: "info", text: "PDF received. Reading tables, invoice lines and OCR fallback…" });
      const token = headers.get("X-STK-ADJ-Token") ?? "";
      let details: Details = {};
      if (token) {
        details = await getJson<Details>(`/api/converters/pdf/result/${token}`).catch(() => ({}));
      }
      setArchive(zip);
      setResult({
        token,
        pages: headers.get("X-STK-ADJ-Pages") ?? "—",
        lines: headers.get("X-STK-ADJ-Invoice-Lines") ?? "—",
        ocr: headers.get("X-STK-ADJ-OCR-Pages") ?? "—",
        withheld: headers.get("X-STK-ADJ-Import-Withheld") === "true",
        filename: "STK-ADJ-PDF-Exports.zip",
        files: details.files ?? [],
        columns: details.preview?.columns ?? [],
        rows: details.preview?.rows ?? [],
      });
      setMessage({ tone: "success", text: "Exports are ready. Pick a format from the Download menu." });
    } catch (error) {
      const text = errorMessage(error, "PDF processing failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  async function download(value: string) {
    if (!result) return;
    setBusy(true);
    try {
      if (result.token) {
        const { blob } = await downloadBlob(
          `/api/converters/pdf/result/${result.token}/download?name=${encodeURIComponent(value)}`,
        );
        saveBlob(blob, value === "all" ? result.filename : value);
      } else if (archive) {
        saveBlob(archive, result.filename);
      }
      setMessage({ tone: "success", text: "Download saved to this computer." });
    } catch (error) {
      const text = errorMessage(error, "Download failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    setFile(null);
    setResult(null);
    setArchive(null);
    setProgress(0);
    setMessage(null);
  }

  if (result) {
    const options: ExportOption[] = [
      { value: "all", label: "All files (ZIP)", hint: "Every workbook, CSV, TXT and the summary" },
      ...result.files.map((entry) => ({ value: entry.name, label: entry.name, hint: formatBytes(entry.size) })),
    ];
    return (
      <div className="space-y-4">
        <SectionCard
          title="Extracted data"
          description="Review the table, copy it, or download the files you need. Nothing downloads by itself."
          actions={
            <>
              <DownloadMenu options={options} busy={busy} onSelect={download} />
              <CopyButton columns={result.columns} rows={result.rows} />
              <Button variant="ghost" size="sm" onClick={startOver} disabled={busy}>
                <RotateCcw />
                Start over
              </Button>
            </>
          }
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Pages read" value={result.pages} />
            <StatCard label="Invoice lines" value={result.lines} />
            <StatCard label="OCR pages" value={result.ocr} />
          </div>

          {result.withheld ? (
            <Notice tone="warning" title="Import TXT withheld">
              Invoice totals did not reconcile, so the iTrade import TXT was withheld. Review the workbook before
              importing.
            </Notice>
          ) : (
            <Notice tone="success">All requested exports were generated.</Notice>
          )}

          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

          {result.columns.length === 0 || result.rows.length === 0 ? (
            <EmptyState>
              No table rows were detected on the first pages. The ZIP still holds every table workbook, CSV and the
              extracted text.
            </EmptyState>
          ) : (
            <ScrollArea className="max-h-[520px] rounded-lg border border-border">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    {result.columns.map((column) => (
                      <TableHead key={column} className="min-w-[120px] whitespace-nowrap">
                        {column}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.rows.map((row, index) => (
                    <TableRow key={index}>
                      {result.columns.map((column) => (
                        <TableCell key={column} className="max-w-[320px] truncate text-sm">
                          {displayCell(row[column])}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}

          <p className="text-xs text-muted-foreground">
            {result.rows.length} rows shown · {result.files.length} files ready
          </p>
        </SectionCard>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <SectionCard
          title="PDF source"
          description="Choose a supplier PDF. The original file is never modified."
        >
          <FileDrop
            accept=".pdf,application/pdf"
            label="PDF document"
            hint="PDF up to 50 MB"
            file={file}
            onFile={setFile}
            disabled={busy}
          />
          {busy ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Upload progress</span>
                <span className="tabular-nums">{Math.round(progress)}%</span>
              </div>
              <Progress value={progress} />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <BusyButton busy={busy} disabled={!file} onClick={process}>
              <FileText />
              {busy ? "Processing…" : "Upload and process PDF"}
            </BusyButton>
            {file ? <Badge variant="secondary">{file.name}</Badge> : null}
          </div>
          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        </SectionCard>
      </div>

      <div className="space-y-4">
        <SectionCard title="Extraction options" description="Defaults match the original desktop workflow.">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-secondary/30 p-3">
              <div className="space-y-1">
                <Label htmlFor="only-data" className="text-sm">
                  Data tables only
                </Label>
                <p className="text-xs text-muted-foreground">
                  Drop invoice headers and totals panels from the extracted tables.
                </p>
              </div>
              <Switch id="only-data" checked={onlyData} onCheckedChange={setOnlyData} />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-secondary/30 p-3">
              <div className="space-y-1">
                <Label htmlFor="merge-same" className="text-sm">
                  Merge matching tables
                </Label>
                <p className="text-xs text-muted-foreground">
                  Join tables that share columns across pages.
                </p>
              </div>
              <Switch id="merge-same" checked={mergeSame} onCheckedChange={setMergeSame} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="iTrade prefix">
                <Input value={prefix} onChange={(event) => setPrefix(event.target.value)} maxLength={12} />
              </Field>
              <Field label="OCR DPI">
                <Select value={dpi} onValueChange={setDpi}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="200">200 DPI</SelectItem>
                    <SelectItem value="300">300 DPI</SelectItem>
                    <SelectItem value="400">400 DPI</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Exports included" description="Download the ZIP or one file at a time.">
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li>Invoice workbook (XLSX)</li>
            <li>iTrade import TXT, withheld when OCR totals fail reconciliation</li>
            <li>Invoice CSV</li>
            <li>Individual table workbooks, CSVs and TXT files</li>
            <li>Processing summary JSON</li>
          </ul>
        </SectionCard>
      </div>
    </div>
  );
}

function displayCell(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 4 }) : "";
  return String(value);
}
