"use client";

import { useMemo, useState } from "react";
import { Download, FileCheck2, Play, Plus, ShieldAlert, UploadCloud } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, EmptyState, Field, FileDrop, Notice, SectionCard, StatCard, StatSkeleton } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadBlob, errorMessage, formatCurrency, formatNumber, saveBlob, sendForm, sendJson } from "@/lib/api";
import { uploadPrivateFile } from "@/lib/blob-upload";

type Cell = string | number | boolean | null | undefined;
type Candidate = Record<string, Cell>;
type Summary = Record<string, number>;
type CategoryRow = Record<string, Cell>;

type AnalyzeResponse = {
  summary: Summary;
  by_category?: CategoryRow[];
  candidates: Candidate[];
  combos: Candidate[];
  swaps: Candidate[];
  session_id?: string | null;
  run_id?: string | null;
};

type Message = { tone: "info" | "success" | "warning" | "error"; text: string };

const CANDIDATE_COLUMNS = [
  "Negative item",
  "Negative barcode",
  "Outer item",
  "Outer barcode",
  "Conv.",
  "Break qty",
  "Cost drift",
  "Verified",
  "Shelf qty",
  "Remarks",
  "Warnings",
] as const;

function titleCase(key: string) {
  return key.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function today() {
  return new Date().toISOString().slice(0, 10).split("-").reverse().join("-");
}

export default function NegativeStockWorkspace({ initialSession }: { initialSession?: Record<string, unknown> | null }) {
  const restored = initialSession && Array.isArray(initialSession.candidates) ? initialSession : null;
  const [master, setMaster] = useState<File | null>(null);
  const [negative, setNegative] = useState<File | null>(null);
  const [verificationFile, setVerificationFile] = useState<File | null>(null);
  const [masterPathname, setMasterPathname] = useState("");
  const [negativePathname, setNegativePathname] = useState("");

  const [threshold, setThreshold] = useState("0.80");
  const [includeSwaps, setIncludeSwaps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(() =>
    restored
      ? {
          tone: "info",
          text: "Saved session restored from MongoDB. Source files are not stored, but the saved candidates are ready for review and export.",
        }
      : null,
  );

  const [candidates, setCandidates] = useState<Candidate[]>(() =>
    restored
      ? (restored.candidates as Candidate[]).map((row) => ({ ...row, use: row.use !== false }))
      : [],
  );
  const [combos, setCombos] = useState<Candidate[]>([]);
  const [swaps, setSwaps] = useState<Candidate[]>([]);
  const [summary, setSummary] = useState<Summary | null>(() =>
    restored
      ? {
          master_items: 0,
          negative_lines: Number(restored.neg_lines || 0),
          negative_value: Number(restored.neg_value || 0),
          candidate_count: Number(restored.n_candidates || (restored.candidates as Candidate[]).length),
          combo_review_count: 0,
          swap_count: 0,
        }
      : null,
  );
  const [byCategory, setByCategory] = useState<CategoryRow[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [candidateQuery, setCandidateQuery] = useState("");

  const [manualSource, setManualSource] = useState("");
  const [manualTarget, setManualTarget] = useState("");
  const [manualQty, setManualQty] = useState("1");
  const [manualConv, setManualConv] = useState("1");

  const [date, setDate] = useState(today());
  const [prepared, setPrepared] = useState("SWASTHIK");
  const [checked, setChecked] = useState("IRSHAD");
  const [verifiedBy, setVerifiedBy] = useState("THALLATH");
  const [prefix, setPrefix] = useState("SML");
  const [remarks, setRemarks] = useState("OUTER BREAK FOR NEGATIVE STOCK");
  const [perSheet, setPerSheet] = useState("11");

  const selected = useMemo(() => candidates.filter((row) => row.use !== false), [candidates]);

  const categories = useMemo(
    () => Array.from(new Set(candidates.map((row) => String(row.category || "")).filter(Boolean))).sort(),
    [candidates],
  );

  const visibleCandidates = useMemo(() => {
    const search = candidateQuery.trim().toLowerCase();
    return candidates
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (categoryFilter !== "All" && row.category !== categoryFilter) return false;
        if (!search) return true;
        return (
          String(row.neg_desc || "").toLowerCase().includes(search) ||
          String(row.par_desc || "").toLowerCase().includes(search) ||
          String(row.neg_bc || "").includes(search) ||
          String(row.par_bc || "").includes(search)
        );
      });
  }, [candidates, categoryFilter, candidateQuery]);

  async function analyze() {
    if (!master || !negative) {
      setMessage({ tone: "warning", text: "Upload both the masterlist CSV and the negative-stock report." });
      return;
    }
    setBusy(true);
    setMessage({ tone: "info", text: "Uploading files privately and running the conservative matcher…" });
    try {
      const [masterBlob, negativeBlob] = await Promise.all([uploadPrivateFile(master), uploadPrivateFile(negative)]);
      setMasterPathname(masterBlob.pathname);
      setNegativePathname(negativeBlob.pathname);
      setMessage({ tone: "info", text: "Files uploaded. Analysing negative-stock lines…" });
      const data = await sendJson<AnalyzeResponse>("/api/negative-stock/analyze/blob", {
        master_pathname: masterBlob.pathname,
        negative_pathname: negativeBlob.pathname,
        threshold: Number(threshold),
        include_swaps: includeSwaps,
      });
      setCandidates((data.candidates || []).map((row) => ({ ...row, use: row.use !== false })));
      setCombos(data.combos || []);
      setSwaps(data.swaps || []);
      setSummary(data.summary || null);
      setByCategory(data.by_category || []);
      setMessage({
        tone: "success",
        text: "Analysis complete. Suggestions only — verify every pair against the shelf before generating sheets.",
      });
    } catch (error) {
      const text = errorMessage(error, "Analysis failed.");
      setMessage({ tone: "error", text });
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  function toggle(index: number) {
    setCandidates((rows) =>
      rows.map((row, position) => (position === index ? { ...row, use: row.use === false } : row)),
    );
  }

  async function downloadVerification() {
    try {
      const { blob } = await downloadBlob("/api/negative-stock/verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidates: selected }),
      });
      saveBlob(blob, "STK-ADJ-Verification.xlsx");
      toast.success("Verification workbook downloaded.");
    } catch (error) {
      const text = errorMessage(error, "Verification export failed.");
      setMessage({ tone: "error", text });
    }
  }

  async function addManualPair() {
    if (!masterPathname || !negativePathname) {
      setMessage({
        tone: "warning",
        text: "Run stock analysis first; manual pairs need the uploaded masterlist and negative report.",
      });
      return;
    }
    setBusy(true);
    try {
      const data = await sendJson<{ candidate: Candidate }>("/api/negative-stock/manual-pair", {
        master_pathname: masterPathname,
        negative_pathname: negativePathname,
        source_barcode: manualSource,
        target_barcode: manualTarget,
        outer_qty: Number(manualQty),
        conversion: Number(manualConv),
      });
      setCandidates((current) => [...current, { ...data.candidate, use: true }]);
      setManualSource("");
      setManualTarget("");
      setMessage({ tone: "success", text: "Manual pair added to the candidate list. Verify it physically first." });
    } catch (error) {
      const text = errorMessage(error, "Manual pair failed.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  async function applyVerification() {
    if (!verificationFile || !candidates.length) {
      setMessage({ tone: "warning", text: "Choose the completed staff verification workbook first." });
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", verificationFile);
      form.append("candidates_json", JSON.stringify(candidates));
      const data = await sendForm<{ candidates: Candidate[]; verified_count: number; rejected_count: number }>(
        "/api/negative-stock/verification/apply",
        form,
      );
      setCandidates(data.candidates || []);
      setMessage({
        tone: "success",
        text: `Verification imported: ${data.verified_count} confirmed, ${data.rejected_count} rejected or unconfirmed.`,
      });
    } catch (error) {
      const text = errorMessage(error, "Verification import failed.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  async function build() {
    if (!selected.length) {
      setMessage({ tone: "warning", text: "Select at least one candidate." });
      return;
    }
    setBusy(true);
    setMessage({ tone: "info", text: "Building the adjustment workbook, reconciliation sheet and iTrade TXT files…" });
    try {
      const { blob, headers } = await downloadBlob("/api/negative-stock/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidates: selected,
          date,
          prepared,
          checked,
          verified: verifiedBy,
          prefix,
          remarks,
          pairs_per_sheet: Number(perSheet),
          live: true,
        }),
      });
      const net = headers.get("X-STK-ADJ-Net") || "0";
      const batch = headers.get("X-STK-ADJ-Saved-Batch");
      saveBlob(blob, `STK-ADJ-${date.replaceAll("-", "")}.zip`);
      setMessage({
        tone: "success",
        text:
          `Generated ${selected.length} selected pairs. TXT net residual: ${formatCurrency(net)}. ` +
          (batch ? "Batch saved to MongoDB." : "MongoDB archive not configured; download saved locally."),
      });
    } catch (error) {
      const text = errorMessage(error, "Workbook generation failed.");
      setMessage({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  }

  const maxCategoryValue = Math.max(...byCategory.map((item) => Math.abs(Number(item.value || 0))), 1);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Source files"
        description="Use the iTrade masterlist CSV and the negative-stock report exported from iTrade."
        actions={
          <BusyButton busy={busy} disabled={!master || !negative} onClick={analyze}>
            <Play />
            {busy ? "Processing…" : "Analyze stock"}
          </BusyButton>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FileDrop
            accept=".csv,text/csv"
            label="Masterlist CSV"
            hint="Exported from iTrade"
            file={master}
            onFile={setMaster}
            disabled={busy}
          />
          <FileDrop
            accept=".xlsx,.xls"
            label="Negative report XLSX/XLS"
            hint="Negative-stock export"
            file={negative}
            onFile={setNegative}
            disabled={busy}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Matching strictness" hint="0.80 is the conservative default.">
            <Input
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
              inputMode="decimal"
            />
          </Field>
          <div className="flex items-center justify-between gap-4 self-end rounded-lg border border-border bg-secondary/30 p-3">
            <div className="space-y-0.5">
              <Label htmlFor="include-swaps" className="text-sm">
                Include wrong-sale swaps
              </Label>
              <p className="text-xs text-muted-foreground">Slower; adds swap suggestions for review.</p>
            </div>
            <Switch id="include-swaps" checked={includeSwaps} onCheckedChange={setIncludeSwaps} />
          </div>
        </div>
      </SectionCard>

      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      {busy && !summary ? <StatSkeleton /> : null}

      {summary ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Object.entries(summary)
            .filter(([key]) => !["units_short", "avg_per_line"].includes(key))
            .map(([key, value]) => (
              <StatCard
                key={key}
                label={titleCase(key)}
                value={key.includes("value") ? formatCurrency(value) : formatNumber(value)}
              />
            ))}
        </div>
      ) : null}

      {byCategory.length > 0 ? (
        <SectionCard
          title="Negative stock by category"
          description="Category-level short value, line count and units from the uploaded report."
        >
          <div className="space-y-3">
            {byCategory.map((item, index) => {
              const value = Math.abs(Number(item.value || 0));
              return (
                <div
                  key={`${item.category}-${index}`}
                  className="grid grid-cols-[minmax(90px,1.2fr)_3fr_auto] items-center gap-3"
                >
                  <span className="truncate text-xs text-muted-foreground">{item.category || "Uncategorised"}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.max((value / maxCategoryValue) * 100, 2)}%` }}
                    />
                  </div>
                  <span className="text-xs tabular-nums text-foreground">{formatCurrency(value)}</span>
                </div>
              );
            })}
          </div>
        </SectionCard>
      ) : null}

      {candidates.length > 0 ? (
        <SectionCard
          title="Matching candidates"
          description={`${selected.length} of ${candidates.length} selected. Confirm every suggested outer against physical stock.`}
          actions={
            <>
              <Button variant="outline" size="sm" onClick={downloadVerification}>
                <FileCheck2 />
                Verification sheet
              </Button>
              <BusyButton size="sm" busy={busy} disabled={!selected.length} onClick={build}>
                <Download />
                Generate ZIP
              </BusyButton>
            </>
          }
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              placeholder="Search item or barcode"
              value={candidateQuery}
              onChange={(event) => setCandidateQuery(event.target.value)}
              className="sm:max-w-xs"
            />
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All categories</SelectItem>
                {categories.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Badge variant="secondary" className="w-fit sm:ml-auto">
              {visibleCandidates.length} shown
            </Badge>
          </div>

          <ScrollArea className="h-[420px] rounded-lg border border-border">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-10" />
                  {CANDIDATE_COLUMNS.map((column) => (
                    <TableHead key={column} className="whitespace-nowrap text-xs">
                      {column}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleCandidates.map(({ row, index }) => (
                  <TableRow key={`${row.neg_bc}-${row.par_bc}-${index}`} data-state={row.use === false ? undefined : "selected"}>
                    <TableCell>
                      <Checkbox
                        checked={row.use !== false}
                        onCheckedChange={() => toggle(index)}
                        aria-label="Include candidate"
                      />
                    </TableCell>
                    <TableCell className="max-w-[220px] truncate text-xs">{row.neg_desc}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{row.neg_bc}</TableCell>
                    <TableCell className="max-w-[220px] truncate text-xs">{row.par_desc}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{row.par_bc}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.conv}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.outers_needed}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {row.cost_drift_pct == null ? "—" : `${Number(row.cost_drift_pct).toFixed(1)}%`}
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.verified ? (
                        <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
                          Yes
                        </Badge>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.actual_shelf_qty ?? "—"}</TableCell>
                    <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                      {row.staff_remarks ?? "—"}
                    </TableCell>
                    <TableCell
                      className={`max-w-[220px] text-xs ${row.problems ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {row.problems || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>

          <Notice tone="warning">
            <span className="inline-flex items-center gap-2">
              <ShieldAlert className="size-4" />
              This tool only prepares proposed adjustments. It never posts stock movements to iTrade.
            </span>
          </Notice>
        </SectionCard>
      ) : null}

      {candidates.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard
            title="Manual barcode pair"
            description="For repacking or pairs the matcher cannot find. Both barcodes must exist in the masterlist."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Outer / source barcode">
                <Input value={manualSource} onChange={(event) => setManualSource(event.target.value)} />
              </Field>
              <Field label="Single / target barcode">
                <Input value={manualTarget} onChange={(event) => setManualTarget(event.target.value)} />
              </Field>
              <Field label="Outer qty">
                <Input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={manualQty}
                  onChange={(event) => setManualQty(event.target.value)}
                />
              </Field>
              <Field label="Conversion">
                <Input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={manualConv}
                  onChange={(event) => setManualConv(event.target.value)}
                />
              </Field>
            </div>
            <BusyButton
              busy={busy}
              disabled={!manualSource || !manualTarget}
              onClick={addManualPair}
            >
              <Plus />
              Add pair
            </BusyButton>
          </SectionCard>

          <SectionCard
            title="Staff verification round-trip"
            description="Download the verification workbook, have staff confirm shelf quantities, then upload it."
          >
            <FileDrop
              accept=".xlsx"
              label="Completed verification workbook"
              hint="XLSX exported by this workspace"
              file={verificationFile}
              onFile={setVerificationFile}
              disabled={busy}
            />
            <BusyButton busy={busy} disabled={!verificationFile} onClick={applyVerification}>
              <UploadCloud />
              Import completed verification
            </BusyButton>
          </SectionCard>
        </div>
      ) : null}

      {combos.length > 0 ? (
        <SectionCard
          title="Manual review required"
          description="Multipacks, combos and sets are deliberately excluded from automatic adjustment matching."
        >
          <ScrollArea className="max-h-72 rounded-lg border border-border">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead className="text-xs">Barcode</TableHead>
                  <TableHead className="text-xs">Description</TableHead>
                  <TableHead className="text-xs">Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {combos.map((row, index) => (
                  <TableRow key={index}>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{row.neg_bc}</TableCell>
                    <TableCell className="max-w-[280px] truncate text-xs">{row.neg_desc}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{row.why}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </SectionCard>
      ) : null}

      {swaps.length > 0 ? (
        <SectionCard
          title="Possible wrong-sale swaps"
          description="Pairs where a similar description may have been sold against the wrong barcode."
        >
          <div className="max-h-64 overflow-auto rounded-lg border border-border">
            <Table>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead className="text-xs">Negative line</TableHead>
                  <TableHead className="text-xs">Suspected item</TableHead>
                  <TableHead className="text-xs text-right">Score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {swaps.map((row, index) => (
                  <TableRow key={index}>
                    <TableCell className="max-w-[260px] truncate text-xs">
                      {row.neg_desc ?? row.description ?? "—"}
                    </TableCell>
                    <TableCell className="max-w-[260px] truncate text-xs">
                      {row.par_desc ?? row.candidate ?? "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {row.score == null ? "—" : Number(row.score).toFixed(3)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </SectionCard>
      ) : null}

      {candidates.length > 0 ? (
        <SectionCard
          title="Build adjustment outputs"
          description="Generates the adjustment workbook, iTrade TXT files and the working reconciliation workbook in one ZIP."
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Date">
              <Input value={date} onChange={(event) => setDate(event.target.value)} placeholder="DD-MM-YYYY" />
            </Field>
            <Field label="Prepared by">
              <Input value={prepared} onChange={(event) => setPrepared(event.target.value)} />
            </Field>
            <Field label="Checked by">
              <Input value={checked} onChange={(event) => setChecked(event.target.value)} />
            </Field>
            <Field label="Verified by">
              <Input value={verifiedBy} onChange={(event) => setVerifiedBy(event.target.value)} />
            </Field>
            <Field label="TXT prefix">
              <Input value={prefix} onChange={(event) => setPrefix(event.target.value)} />
            </Field>
            <Field label="Pairs per sheet">
              <Input
                type="number"
                min="1"
                max="60"
                value={perSheet}
                onChange={(event) => setPerSheet(event.target.value)}
              />
            </Field>
            <Field label="Remarks" className="sm:col-span-2">
              <Input value={remarks} onChange={(event) => setRemarks(event.target.value)} />
            </Field>
          </div>
          <BusyButton busy={busy} disabled={!selected.length} onClick={build}>
            <Download />
            {busy ? "Building…" : `Generate adjustment ZIP (${selected.length})`}
          </BusyButton>
        </SectionCard>
      ) : null}

      {!summary && !busy ? (
        <EmptyState>Upload both source files and run the analysis to see candidates.</EmptyState>
      ) : null}
    </div>
  );
}
