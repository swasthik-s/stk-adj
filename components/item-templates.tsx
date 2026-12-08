"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileDown, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, Field, JsonEditor, ListSkeleton, Notice, SectionCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadBlob, errorMessage, getJson, saveBlob, sendJson } from "@/lib/api";

type Kind = "creation" | "activation" | "description";

type SavedTemplate = {
  id?: string;
  ref?: string;
  kind?: string;
  filename?: string;
  note?: string;
  at?: string;
  header?: Record<string, string>;
  rows?: unknown[];
};

const EXAMPLES: Record<Kind, unknown[]> = {
  creation: [
    { subcat: "BEVERAGES", single: "", outer: "", desc: "PRODUCT DESCRIPTION", unit: "PCS", packing: "1", cost: 0, rsp: 0 },
  ],
  activation: [
    { subcat: "BEVERAGES", single: "6291100000000", outer: "", desc: "PRODUCT DESCRIPTION", unit: "PCS", packing: "1", cost: 0, rsp: 0 },
  ],
  description: [
    { single: "6291100000000", outer: "", old_desc: "OLD DESCRIPTION", new_desc: "NEW DESCRIPTION", unit: "PCS", cost: 0, rsp: 0 },
  ],
};

const LABELS: Record<Kind, string> = {
  creation: "Item creation",
  activation: "Item activation",
  description: "Description update",
};

type Message = { tone: "info" | "success" | "error"; text: string };

export default function ItemTemplatesWorkspace() {
  const [kind, setKind] = useState<Kind>("creation");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [vendor, setVendor] = useState("");
  const [maingrp, setMaingrp] = useState("");
  const [reason, setReason] = useState("");
  const [remark, setRemark] = useState("");
  const [prepared, setPrepared] = useState("SWASTHIK");
  const [purchaser, setPurchaser] = useState("");
  const [approved, setApproved] = useState("");
  const [ref, setRef] = useState("");
  const [rows, setRows] = useState(JSON.stringify(EXAMPLES.creation, null, 2));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [saved, setSaved] = useState<SavedTemplate[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(true);

  const refreshSaved = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const data = await getJson<{ items: SavedTemplate[] }>("/api/item-templates");
      setSaved(data.items ?? []);
    } catch {
      setSaved([]);
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getJson<{ items: SavedTemplate[] }>("/api/item-templates");
        if (!cancelled) setSaved(data.items ?? []);
      } catch {
        if (!cancelled) setSaved([]);
      } finally {
        if (!cancelled) setLoadingSaved(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function header() {
    return { date, vendor, maingrp, reason, remark, prepared, purchaser, approved };
  }

  function parseRows(): unknown[] {
    const parsed = JSON.parse(rows);
    if (!Array.isArray(parsed)) throw new Error("Rows must be a JSON array.");
    return parsed;
  }

  async function generate() {
    setBusy(true);
    setMessage(null);
    try {
      const parsed = parseRows();
      const { blob } = await downloadBlob("/api/item-templates/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, header: header(), rows: parsed, ref }),
      });
      saveBlob(blob, `${ref || kind.toUpperCase()}.pdf`);
      setMessage({ tone: "success", text: "PDF generated. Check all values and signatories before submission." });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Could not generate the PDF.") });
    } finally {
      setBusy(false);
    }
  }

  async function saveTemplate() {
    setBusy(true);
    try {
      const parsed = parseRows();
      const data = await sendJson<{ ref: string }>("/api/item-templates/save", {
        kind,
        header: header(),
        rows: parsed,
        ref,
        filename: `${ref || kind.toUpperCase()}.pdf`,
      });
      setRef(data.ref);
      await refreshSaved();
      setMessage({ tone: "success", text: `Request saved to the archive as ${data.ref}.` });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Template save failed.") });
    } finally {
      setBusy(false);
    }
  }

  async function loadTemplate(id: string) {
    try {
      const data = await getJson<SavedTemplate>(`/api/item-templates/${id}`);
      setKind((data.kind as Kind) ?? "creation");
      setRef(data.ref ?? "");
      setDate(data.header?.date ?? "");
      setVendor(data.header?.vendor ?? "");
      setMaingrp(data.header?.maingrp ?? "");
      setReason(data.header?.reason ?? "");
      setRemark(data.header?.remark ?? "");
      setPrepared(data.header?.prepared ?? "");
      setPurchaser(data.header?.purchaser ?? "");
      setApproved(data.header?.approved ?? "");
      setRows(JSON.stringify(data.rows ?? [], null, 2));
      setMessage({ tone: "info", text: "Saved request loaded for editing." });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "Could not load the saved request.") });
    }
  }

  async function downloadSaved(id: string, filename: string) {
    try {
      const { blob } = await downloadBlob(`/api/item-templates/${id}/pdf`);
      saveBlob(blob, filename || "item-template.pdf");
    } catch (error) {
      toast.error(errorMessage(error, "Saved PDF is unavailable."));
    }
  }

  async function removeTemplate(id: string) {
    try {
      await sendJson(`/api/item-templates/${id}`, null, "DELETE");
      await refreshSaved();
      toast.success("Saved request removed.");
    } catch (error) {
      toast.error(errorMessage(error, "Delete failed."));
    }
  }

  function changeKind(next: Kind) {
    setKind(next);
    setRows(JSON.stringify(EXAMPLES[next], null, 2));
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Request type"
        description="Each type keeps the existing approval layout and GP% calculation."
      >
        <Tabs value={kind} onValueChange={(value) => changeKind(value as Kind)}>
          <TabsList>
            {(Object.keys(LABELS) as Kind[]).map((option) => (
              <TabsTrigger key={option} value={option}>
                {LABELS[option]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </SectionCard>

      <SectionCard title="Request details" description="Header values printed on the generated PDF.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Date">
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label="Vendor">
            <Input value={vendor} onChange={(event) => setVendor(event.target.value)} />
          </Field>
          <Field label="Main group">
            <Input value={maingrp} onChange={(event) => setMaingrp(event.target.value)} />
          </Field>
          <Field label="Reason">
            <Input value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Field label="Remark">
            <Input value={remark} onChange={(event) => setRemark(event.target.value)} />
          </Field>
          <Field label="Reference">
            <Input value={ref} onChange={(event) => setRef(event.target.value)} placeholder="Generated if blank" />
          </Field>
          <Field label="Prepared by">
            <Input value={prepared} onChange={(event) => setPrepared(event.target.value)} />
          </Field>
          <Field label="Purchaser">
            <Input value={purchaser} onChange={(event) => setPurchaser(event.target.value)} />
          </Field>
          <Field label="Approved by">
            <Input value={approved} onChange={(event) => setApproved(event.target.value)} />
          </Field>
        </div>
      </SectionCard>

      <SectionCard
        title="Request rows"
        description="Edit the JSON rows using the field keys for the selected request type."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={saveTemplate} disabled={busy}>
              <Save />
              Save request
            </Button>
            <Button size="sm" onClick={generate} disabled={busy}>
              <FileDown />
              Generate PDF
            </Button>
          </>
        }
      >
        <JsonEditor
          label="Rows (JSON array)"
          value={rows}
          onChange={setRows}
          rows={14}
          hint="cost and rsp are numeric. Barcodes must be strings."
        />
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      </SectionCard>

      <SectionCard
        title="Saved requests"
        description="Generated PDFs and their source rows, stored in MongoDB."
        actions={
          <Button variant="outline" size="sm" onClick={refreshSaved}>
            <RefreshCw />
            Refresh
          </Button>
        }
      >
        {loadingSaved ? (
          <ListSkeleton rows={3} />
        ) : saved.length === 0 ? (
          <Notice tone="info">No saved requests yet. Saving requires MongoDB to be configured.</Notice>
        ) : (
          <div className="space-y-2">
            {saved.map((item) => (
              <div
                key={String(item.id ?? item.ref)}
                className="flex flex-col gap-2 rounded-lg border border-border bg-secondary/30 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-medium">{item.ref || item.filename || "Request"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {LABELS[(item.kind as Kind) ?? "creation"]}
                    {item.filename ? ` · ${item.filename}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{item.kind ?? "creation"}</Badge>
                  <BusyButton variant="outline" size="sm" onClick={() => loadTemplate(String(item.id))}>
                    Load
                  </BusyButton>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => downloadSaved(String(item.id), String(item.filename ?? "item-template.pdf"))}
                  >
                    <Download />
                    PDF
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete saved request"
                    onClick={() => removeTemplate(String(item.id))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
