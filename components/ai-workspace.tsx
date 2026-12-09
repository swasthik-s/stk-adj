"use client";

import { useMemo, useState } from "react";
import { Send, Sparkles } from "lucide-react";

import { openModule } from "@/components/catalogue-shared";
import { BusyButton, EmptyState, Notice, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, sendJson } from "@/lib/api";
import { analyzeCatalogue } from "@/lib/catalogue/analytics";
import { analyzeRisks, calcMarginPct, formatMoney } from "@/lib/catalogue/retail-math";
import { useCatalogueStore } from "@/lib/catalogue/store";
import type { Item } from "@/lib/catalogue/types";

type Message = { role: "user" | "assistant"; text: string };

const PROMPTS = [
  "Which items lose money right now?",
  "What should I reprice first?",
  "Where is my stock at risk?",
  "Which supplier items are missing cost?",
];

function itemLine(item: Item): string {
  const gp = calcMarginPct(item.cost, item.price);
  return `${item.name} | barcode ${item.barcode} | ${item.category || "no category"} | cost ${item.cost ?? "—"} | price ${item.price ?? "—"} | GP ${gp === null ? "—" : `${gp.toFixed(1)}%`} | stock ${item.stock} | daily ${item.dailySales ?? "—"}`;
}

export default function AiWorkspace() {
  const store = useCatalogueStore();
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const snapshot = useMemo(() => {
    if (store.items.length === 0) return "The catalogue is empty.";
    const stats = analyzeCatalogue(store.items, {
      lowCoverDays: store.settings.lowCoverDays,
      expiryWarningDays: store.settings.expiryWarningDays,
      requireImage: store.settings.requireImage,
    });
    const risks = analyzeRisks(store.items, store.settings.lowMarginPct, store.settings.expiryWarningDays).slice(0, 25);
    const negative = store.items.filter((item) => item.stock < 0).slice(0, 15);
    const missing = store.items.filter((item) => item.cost === null || item.cost <= 0).slice(0, 15);
    const single = store.items
      .filter((item) => item.cost !== null && item.price !== null && item.stock > 0)
      .sort((a, b) => (calcMarginPct(a.cost, a.price) ?? 0) - (calcMarginPct(b.cost, b.price) ?? 0))
      .slice(0, 15);

    return [
      `Items: ${stats.skus}. Categories: ${new Set(store.items.map((item) => item.category).filter(Boolean)).size}. Stock value at cost: ${formatMoney(stats.inventoryValue)}. Retail: ${formatMoney(stats.retailValue)}.`,
      `Average GP: ${stats.avgGp === null ? "not available" : `${stats.avgGp.toFixed(1)}%`}. Negative stock: ${stats.negativeStock}. Missing cost: ${stats.missingCost}. Near expiry: ${stats.expiring}. Low cover: ${stats.lowCover}. Overstock: ${stats.overstock}.`,
      `Margin bands (items): ${stats.marginBands.map((band) => `${band.label}: ${band.count}`).join(", ")}.`,
      `Pending approvals: ${store.approvals.filter((entry) => entry.status === "Pending").length}. Role: ${store.role}.`,
      "",
      "LOWEST MARGIN ITEMS:",
      ...single.map(itemLine),
      "",
      "NEGATIVE STOCK ITEMS:",
      ...negative.map(itemLine),
      "",
      "MISSING COST ITEMS:",
      ...missing.map(itemLine),
      "",
      "TOP RISK FINDINGS:",
      ...risks.map((risk) => `${risk.severity} · ${risk.type} · ${risk.item.name} · ${risk.evidence} · action: ${risk.suggestedAction}`),
    ].join("\n");
  }, [store.items, store.approvals, store.role, store.settings]);

  async function ask(text: string) {
    const prompt = text.trim();
    if (!prompt || busy) return;
    setBusy(true);
    setError(null);
    setMessages((current) => [...current, { role: "user", text: prompt }]);
    setQuestion("");
    try {
      const data = await sendJson<{ configured: boolean; answer: string }>("/api/copilot", {
        question: prompt,
        context: snapshot,
      });
      setMessages((current) => [...current, { role: "assistant", text: data.answer }]);
      if (!data.configured) setError("AI is not connected yet.");
    } catch (cause) {
      const message = errorMessage(cause, "The AI request failed.");
      setError(message);
      setMessages((current) => [...current, { role: "assistant", text: message }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Ask the catalogue"
        description="The assistant reads a compact snapshot of this workspace: totals, lowest margins, negative stock, missing cost and open risks. It cannot change data."
        actions={
          <Button variant="ghost" size="sm" onClick={() => openModule("reports")}>
            Open reports
          </Button>
        }
      >
        {store.items.length === 0 ? (
          <EmptyState>
            Import the masterlist first, then ask questions about margins, stock and risk.
            <span className="mt-2 block">
              <Button size="sm" onClick={() => openModule("catalogue")}>
                Open Catalogue
              </Button>
            </span>
          </EmptyState>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {PROMPTS.map((prompt) => (
                <Button key={prompt} variant="outline" size="sm" disabled={busy} onClick={() => void ask(prompt)}>
                  <Sparkles />
                  {prompt}
                </Button>
              ))}
            </div>

            {error ? <Notice tone="warning" title="AI setup">{error}</Notice> : null}

            <div className="space-y-2">
              {messages.length === 0 ? (
                <EmptyState>Pick a question above, or type your own.</EmptyState>
              ) : (
                messages.map((message, index) => (
                  <div
                    key={index}
                    className={`rounded-lg border px-3 py-2 text-sm ${
                      message.role === "user" ? "border-border bg-secondary/40" : "border-border bg-card"
                    }`}
                  >
                    <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      {message.role === "user" ? "You" : "Assistant"}
                    </span>
                    <p className="whitespace-pre-line leading-relaxed">{message.text}</p>
                  </div>
                ))
              )}
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void ask(question);
              }}
            >
              <Input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="Ask about margins, stock, expiry or suppliers"
                className="h-9"
              />
              <BusyButton type="submit" size="sm" busy={busy} disabled={!question.trim()}>
                <Send />
                Send
              </BusyButton>
            </form>
          </>
        )}
      </SectionCard>

      <SectionCard title="Connect a model" description="The API stays the same; choose the model by environment variable.">
        <ul className="space-y-2 text-sm text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">Cloud:</span> set <code>OPENAI_API_KEY</code>, and optionally{" "}
            <code>OPENAI_BASE_URL</code> and <code>OPENAI_MODEL</code>.
          </li>
          <li>
            <span className="font-medium text-foreground">Local and offline:</span> run Ollama, then set{" "}
            <code>OPENAI_BASE_URL=http://127.0.0.1:11434/v1</code> and <code>OPENAI_MODEL=llama3.2</code>. No key is
            needed for a loopback address.
          </li>
          <li>The assistant only sees the snapshot shown above. It never writes to the catalogue.</li>
        </ul>
      </SectionCard>
    </div>
  );
}
