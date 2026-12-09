"use client";

import { useState } from "react";
import { ClipboardPaste, Plus, RotateCcw, ScanText, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { CopyButton, DownloadMenu, type ExportOption } from "@/components/export-actions";
import { BusyButton, Field, FileDrop, Notice, SectionCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { downloadBlob, errorMessage, saveBlob, sendForm, sendJson } from "@/lib/api";

type Row = Record<string, string>;

type Extracted = { columns: string[]; rows: Row[]; raw_text: string; source_name: string };

const EXPORTS: ExportOption[] = [
  { value: "zip", label: "All files (ZIP)", hint: "Excel, CSV, text and raw text" },
  { value: "xlsx", label: "Excel workbook (.xlsx)", hint: "Formatted sheet" },
  { value: "csv", label: "CSV (.csv)", hint: "Comma separated, opens in Excel" },
  { value: "txt", label: "Text (.txt)", hint: "Tab separated" },
  { value: "raw", label: "Raw text (.txt)", hint: "Text before it was split into cells" },
];

const FILE_TYPES: Record<string, string> = {
  zip: "-exports.zip",
  xlsx: ".xlsx",
  csv: ".csv",
  txt: ".txt",
  raw: "-raw.txt",
};

export default function ImageWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState("Only Table");
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [rawText, setRawText] = useState("");
  const [name, setName] = useState("image");
  const [text, setText] = useState("");
  const [showText, setShowText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);

  const extracted = columns.length > 0;

  function applyResult(data: Extracted) {
    setColumns(data.columns ?? []);
    setRows((data.rows ?? []).map((row) => normalizeRow(row, data.columns ?? [])));
    setRawText(data.raw_text ?? "");
    setName(data.source_name || "image");
    setMessage({ tone: "success", text: "Grid ready. Fix any mistakes, then copy or download." });
  }

  async function pasteImage() {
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

  async function readClipboardText() {
    try {
      const pasted = await navigator.clipboard.readText();
      if (!pasted.trim()) {
        setMessage({ tone: "error", text: "The clipboard holds no text." });
        return;
      }
      setText(pasted);
      setMessage({ tone: "info", text: "Text pasted. Choose Extract from text." });
    } catch {
      setMessage({
        tone: "error",
        text: "Clipboard read was blocked. Click the text box and press Ctrl+V.",
      });
    }
  }

  async function analyze() {
    if (!file) return;
    setBusy(true);
    setMessage({ tone: "info", text: "Sending the image and reconstructing visual rows with local OCR…" });
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("mode", mode);
      applyResult(await sendForm<Extracted>("/api/converters/image/analyze", form));
    } catch (error) {
      const failure = errorMessage(error, "OCR failed.");
      setMessage({ tone: "error", text: failure });
      toast.error(failure);
    } finally {
      setBusy(false);
    }
  }

  async function analyzeText() {
    if (!text.trim()) return;
    setBusy(true);
    setMessage({ tone: "info", text: "Splitting the pasted text into rows and columns…" });
    try {
      applyResult(await sendJson<Extracted>("/api/converters/text/analyze", { text, mode }));
    } catch (error) {
      const failure = errorMessage(error, "Text parsing failed.");
      setMessage({ tone: "error", text: failure });
      toast.error(failure);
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

  function startOver() {
    setFile(null);
    setColumns([]);
    setRows([]);
    setRawText("");
    setName("image");
    setText("");
    setShowText(false);
    setMessage(null);
  }

  async function exportData(format: string) {
    setBusy(true);
    try {
      const { blob } = await downloadBlob("/api/converters/image/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, columns, raw_text: rawText, filename: name, format }),
      });
      saveBlob(blob, `${name}${FILE_TYPES[format] ?? "-exports.zip"}`);
      setMessage({ tone: "success", text: "Download saved to this computer." });
    } catch (error) {
      const failure = errorMessage(error, "Export failed.");
      setMessage({ tone: "error", text: failure });
      toast.error(failure);
    } finally {
      setBusy(false);
    }
  }

  if (extracted) {
    return (
      <div className="space-y-4">
        <SectionCard
          title="Extracted data"
          description="Fix any OCR mistakes. Copy the table or download the files you need."
          actions={
            <>
              <DownloadMenu options={EXPORTS} busy={busy} onSelect={exportData} />
              <CopyButton columns={columns} rows={rows} />
              <Button variant="ghost" size="sm" onClick={startOver} disabled={busy}>
                <RotateCcw />
                Start over
              </Button>
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {rows.length} rows · {columns.length} columns
            </Badge>
            <Button variant="outline" size="sm" onClick={addRow}>
              <Plus />
              Add row
            </Button>
          </div>

          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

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
        </SectionCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Image or text source"
        description="OCR groups text by vertical position and separates columns using horizontal gaps. Pasted text splits on tabs, commas or two or more spaces."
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
            <Button variant="outline" className="w-full" onClick={pasteImage}>
              <ClipboardPaste />
              Paste image from clipboard
            </Button>
            <BusyButton className="w-full" busy={busy} disabled={!file} onClick={analyze}>
              <ScanText />
              {busy ? "Reading…" : "Extract data"}
            </BusyButton>
            <Button variant="ghost" className="w-full" onClick={() => setShowText((value) => !value)}>
              <ClipboardPaste />
              {showText ? "Hide paste text" : "Paste text instead"}
            </Button>
          </div>
        </div>

        {showText ? (
          <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Paste text from clipboard</span>
              <Button variant="ghost" size="xs" onClick={readClipboardText}>
                <ClipboardPaste />
                Read clipboard
              </Button>
            </div>
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={6}
              spellCheck={false}
              placeholder={"Paste rows copied from Excel, a PDF viewer or a web page.\nEach line becomes a row."}
            />
            <div className="flex justify-end">
              <BusyButton size="sm" variant="secondary" busy={busy} disabled={!text.trim()} onClick={analyzeText}>
                <ScanText />
                Extract from text
              </BusyButton>
            </div>
          </div>
        ) : null}

        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </SectionCard>
    </div>
  );
}
