"use client";

import { useState } from "react";
import { Download, FileText } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, Field, FileDrop, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { downloadBlob, errorMessage, saveBlob } from "@/lib/api";
import { uploadPrivateFile } from "@/lib/blob-upload";

type Result = {
  pages: string;
  lines: string;
  ocr: string;
  withheld: boolean;
  filename: string;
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
  const [blob, setBlob] = useState<Blob | null>(null);

  async function process() {
    if (!file) return;
    setBusy(true);
    setResult(null);
    setBlob(null);
    setProgress(0);
    setMessage({ tone: "info", text: "Uploading the PDF to private storage, then extracting pages…" });
    try {
      const stored = await uploadPrivateFile(file, setProgress);
      setMessage({ tone: "info", text: "Upload complete. Reading tables, invoice lines and OCR fallback…" });
      const { blob: archive, headers } = await downloadBlob("/api/converters/pdf/blob", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pathname: stored.pathname,
          only_data: onlyData,
          merge_same: mergeSame,
          prefix,
          dpi: Number(dpi),
        }),
      });
      setBlob(archive);
      setResult({
        pages: headers.get("X-STK-ADJ-Pages") ?? "—",
        lines: headers.get("X-STK-ADJ-Invoice-Lines") ?? "—",
        ocr: headers.get("X-STK-ADJ-OCR-Pages") ?? "—",
        withheld: headers.get("X-STK-ADJ-Import-Withheld") === "true",
        filename: "STK-ADJ-PDF-Exports.zip",
      });
      setMessage({ tone: "success", text: "Exports are ready. Download the ZIP below." });
      saveBlob(archive, "STK-ADJ-PDF-Exports.zip");
    } catch (error) {
      const text = errorMessage(error, "PDF processing failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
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

        {result ? (
          <SectionCard
            title="Processing result"
            description="Summary headers returned with the generated archive."
            actions={
              blob ? (
                <BusyButton
                  variant="outline"
                  onClick={() => saveBlob(blob, result.filename)}
                >
                  <Download />
                  Download ZIP
                </BusyButton>
              ) : null
            }
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Pages read" value={result.pages} />
              <StatCard label="Invoice lines" value={result.lines} />
              <StatCard label="OCR pages" value={result.ocr} />
            </div>
            {result.withheld ? (
              <Notice tone="warning" title="Import TXT withheld">
                Invoice totals did not reconcile, so the iTrade import TXT was withheld. Review the workbook
                before importing.
              </Notice>
            ) : (
              <Notice tone="success">All requested exports were generated.</Notice>
            )}
          </SectionCard>
        ) : null}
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

        <SectionCard title="Exports included" description="Everything is bundled into a single ZIP.">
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
