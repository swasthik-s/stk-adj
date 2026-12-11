"use client";

import { useEffect, useState } from "react";
import { PlugZap, RefreshCw, Save, Unplug } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, Notice, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, errorMessage, getJson, sendJson } from "@/lib/api";

type DatabaseMode = "offline" | "cloud";

type DatabaseState = {
  mode: DatabaseMode;
  engine?: string;
  uri: string;
  database: string;
  connected: boolean;
  detail: string;
  stats?: { items?: number } | null;
};

const FALLBACK: DatabaseState = {
  mode: "offline",
  uri: "",
  database: "stockadj",
  connected: false,
  detail: "",
  stats: null,
};

export default function DatabaseWorkspace() {
  const [state, setState] = useState<DatabaseState>(FALLBACK);
  const [uri, setUri] = useState("");
  const [busy, setBusy] = useState(true);
  const [testing, setTesting] = useState(false);
  const [offline, setOffline] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);

  function apply(data: DatabaseState) {
    setState(data);
    setUri(data.uri ?? "");
  }

  async function load() {
    setBusy(true);
    try {
      apply(await getJson<DatabaseState>("/api/database"));
      setOffline(false);
      setMessage(null);
    } catch (error) {
      setOffline(true);
      setMessage(
        error instanceof ApiError && error.status >= 500
          ? null
          : { tone: "error", text: errorMessage(error, "Cannot reach the local service.") },
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getJson<DatabaseState>("/api/database");
        if (!cancelled) {
          apply(data);
          setOffline(false);
        }
      } catch {
        if (!cancelled) setOffline(true);
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function test() {
    setTesting(true);
    try {
      const result = await sendJson<{ ok: boolean; detail: string }>("/api/database/test", { uri });
      setMessage({ tone: result.ok ? "success" : "error", text: result.detail });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "The connection test failed.") });
    } finally {
      setTesting(false);
    }
  }

  async function save(mode: DatabaseMode) {
    setBusy(true);
    try {
      const data = await sendJson<DatabaseState>(
        "/api/database",
        { mode, uri: mode === "offline" ? "" : uri, database: state.database || "stockadj" },
        "PUT",
      );
      apply(data);
      setMessage({
        tone: mode === "offline" ? "info" : data.connected ? "success" : "error",
        text: mode === "offline" ? "The app keeps its items on this PC." : data.detail || "Saved.",
      });
      toast.success(mode === "offline" ? "Using this PC only" : "Database saved");
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "The connection could not be saved.") });
    } finally {
      setBusy(false);
    }
  }

  const connected = state.mode === "cloud" && state.connected;
  const engine = state.engine === "postgres" ? "Supabase Postgres" : state.engine === "mongo" ? "MongoDB" : "No database";
  const status = state.mode === "offline" ? "This PC only" : connected ? "Connected" : "Not connected";
  const items = state.stats?.items;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Database"
        description="Paste one connection string. The item master then saves to Supabase, so every PC sees the same items."
        actions={
          <Button variant="outline" size="sm" onClick={load} disabled={busy}>
            <RefreshCw />
            Check again
          </Button>
        }
      >
        {offline ? (
          <Notice tone="error">
            The local service is not running, so the app cannot read or save database settings. Start it with{" "}
            <span className="font-mono text-xs">npm run dev:api</span> and try again.
          </Notice>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="db-uri">Connection string</Label>
          <Input
            id="db-uri"
            value={uri}
            onChange={(event) => setUri(event.target.value)}
            placeholder="postgresql://postgres.xxxx:password@aws-1-xxxx.pooler.supabase.com:5432/postgres"
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            In Supabase open Connect, then Session pooler, and copy the URI. It holds the password and is
            saved only on this PC.
          </p>
        </div>

        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

        <div className="flex flex-wrap items-center gap-2">
          <BusyButton variant="outline" busy={testing} onClick={test} disabled={offline || !uri.trim()}>
            <PlugZap />
            Test connection
          </BusyButton>
          <BusyButton busy={busy} onClick={() => save("cloud")} disabled={offline || !uri.trim()}>
            <Save />
            Save and use
          </BusyButton>
          {state.mode === "cloud" ? (
            <Button variant="ghost" size="sm" onClick={() => save("offline")} disabled={busy || offline}>
              <Unplug />
              Use this PC only
            </Button>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {engine} · {status}
            {typeof items === "number" ? ` · ${items.toLocaleString()} items stored` : ""}
          </span>
        </div>
      </SectionCard>

      <SectionCard title="Status" description="The service reads this setting every time it saves an item.">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Database</dt>
            <dd className="font-medium">{engine}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">State</dt>
            <dd className="font-medium">{status}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Items stored</dt>
            <dd className="font-medium tabular-nums">{typeof items === "number" ? items.toLocaleString() : "—"}</dd>
          </div>
        </dl>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {state.mode === "cloud" && state.uri
            ? `${state.uri.replace(/(:\/\/[^:]+:)[^@]+@/, "$1***@")} · ${state.detail}`
            : state.mode === "offline"
              ? "This PC only. Items stay in the browser on this PC and no database is used."
              : state.detail || "No database is set."}
        </p>
      </SectionCard>
    </div>
  );
}
