"use client";

import { useEffect, useState } from "react";
import { CloudCog, DatabaseZap, PlugZap, RefreshCw, Save, Unplug } from "lucide-react";
import { toast } from "sonner";

import { BusyButton, Notice, SectionCard } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, errorMessage, getJson, sendJson } from "@/lib/api";
import { refreshCatalogue } from "@/lib/catalogue/store";

type DatabaseMode = "offline" | "cloud";

type LocalState = {
  installed: boolean;
  running: boolean;
  uri: string;
  data_dir: string;
  detail: string;
};

type SyncState = {
  enabled: boolean;
  cloud: string;
  cloud_detail: string;
  pending: number;
  failed: number;
  tables: number;
  local_tables?: number | null;
  cloud_tables?: number | null;
  last_sync?: string | null;
  last_push?: string | null;
  last_pull?: string | null;
  last_error: string;
};

type DatabaseState = {
  mode: DatabaseMode;
  engine?: string;
  uri: string;
  active?: string;
  using_local?: boolean;
  database: string;
  connected: boolean;
  detail: string;
  stats?: { items?: number } | null;
  local?: LocalState;
  sync?: SyncState;
  tables?: number;
};

const FALLBACK: DatabaseState = {
  mode: "offline",
  uri: "",
  database: "stockadj",
  connected: false,
  detail: "",
  stats: null,
};

const CLOUD_LABEL: Record<string, string> = {
  connected: "Connected — syncing",
  unavailable: "Offline — changes wait on this PC",
  disabled: "Off",
  not_set: "No Supabase connection string",
  pending: "Waiting for the first sync",
};

function when(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString();
}

export default function DatabaseWorkspace() {
  const [state, setState] = useState<DatabaseState>(FALLBACK);
  const [uri, setUri] = useState("");
  const [busy, setBusy] = useState(true);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [building, setBuilding] = useState(false);
  const [offline, setOffline] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);

  function apply(data: DatabaseState, keepUri = false) {
    setState(data);
    if (!keepUri) setUri(data.uri ?? "");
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
    // Keep the sync status fresh without touching what the user types.
    const timer = window.setInterval(() => {
      void getJson<DatabaseState>("/api/database")
        .then((data) => {
          if (!cancelled) {
            apply(data, true);
            setOffline(false);
          }
        })
        .catch(() => undefined);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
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
      void refreshCatalogue();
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

  async function syncNow() {
    setSyncing(true);
    try {
      const result = await sendJson<{ ok: boolean; detail: string }>("/api/sync/run", {});
      setMessage({ tone: result.ok ? "success" : "info", text: result.detail });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "The sync could not run.") });
    } finally {
      setSyncing(false);
      try {
        apply(await getJson<DatabaseState>("/api/database"), true);
      } catch {
        /* keep the current view */
      }
      // The sync can bring new items from Supabase. Read them again.
      void refreshCatalogue();
    }
  }

  async function buildTables() {
    setBuilding(true);
    try {
      const result = await sendJson<{ ok: boolean; targets: Record<string, { ok: boolean; detail: string; applied: string[] }> }>(
        "/api/intel/migrate",
        {},
      );
      const lines = Object.entries(result.targets || {}).map(([name, target]) =>
        `${name === "local" ? "Local" : "Supabase"}: ${target.detail}`,
      );
      setMessage({ tone: result.ok ? "success" : "error", text: lines.join(" · ") || "Done." });
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error, "The tables could not be built.") });
    } finally {
      setBuilding(false);
      try {
        apply(await getJson<DatabaseState>("/api/database"), true);
      } catch {
        /* keep the current view */
      }
    }
  }

  const connected = (state.mode === "cloud" && state.connected) || Boolean(state.using_local && state.connected);
  const engine =
    state.engine === "postgres"
      ? state.using_local
        ? "Local PostgreSQL + Supabase"
        : "Supabase Postgres"
      : state.engine === "mongo"
        ? "MongoDB"
        : "No database";
  const status = state.using_local
    ? "Local PostgreSQL (working copy)"
    : state.mode === "offline"
      ? "This PC only"
      : connected
        ? "Connected"
        : "Not connected";
  const items = state.stats?.items;
  const local = state.local;
  const sync = state.sync;
  const syncState = sync ? (CLOUD_LABEL[sync.cloud] ?? sync.cloud) : "—";

  return (
    <div className="space-y-4">
      <SectionCard
        title="Database"
        description="Supabase is the master. This PC keeps its own PostgreSQL copy, so the app stays fast and keeps working when the connection drops. Every change syncs to Supabase when the connection is back."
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
          <Label htmlFor="db-uri">Supabase connection string (master)</Label>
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
            saved only on this PC. Missing tables are built in Supabase automatically.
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

      <SectionCard
        title="Local PostgreSQL and Supabase sync"
        description="The sync runs by itself every few seconds. It sends local changes up, brings Supabase changes down, and builds missing Supabase tables."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={buildTables} disabled={building || offline}>
              <DatabaseZap />
              {building ? "Building tables…" : "Build tables"}
            </Button>
            <BusyButton size="sm" busy={syncing} onClick={syncNow} disabled={offline || !sync?.enabled}>
              <CloudCog />
              Sync now
            </BusyButton>
          </div>
        }
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Local PostgreSQL</dt>
            <dd className="font-medium">
              {local?.installed
                ? local.running
                  ? "Running on this PC"
                  : "Stopped"
                : "Not set up"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Supabase sync</dt>
            <dd className="font-medium">{syncState}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Waiting to send</dt>
            <dd className="font-medium tabular-nums">
              {sync ? sync.pending.toLocaleString() : "—"}
              {sync && sync.failed > 0 ? (
                <span className="ml-2 text-xs font-normal text-destructive">
                  {sync.failed} failed
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Tables built</dt>
            <dd className="font-medium tabular-nums">
              {sync
                ? `${sync.cloud_tables ?? "—"} in Supabase · ${sync.local_tables ?? "—"} on this PC · ${sync.tables} expected`
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Last sync</dt>
            <dd className="font-medium">{when(sync?.last_sync)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Last change sent / received</dt>
            <dd className="font-medium">
              {when(sync?.last_push)} / {when(sync?.last_pull)}
            </dd>
          </div>
        </dl>
        {sync?.last_error ? (
          <p className="text-xs leading-relaxed text-destructive">{sync.last_error}</p>
        ) : null}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {sync?.cloud_detail || local?.detail || "Waiting for status."}
        </p>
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
            ? `${state.using_local ? "Working copy: local PostgreSQL · " : ""}${state.uri.replace(/(:\/\/[^:]+:)[^@]+@/, "$1***@")} · ${state.detail}`
            : state.mode === "offline"
              ? "This PC only. Items stay in the browser on this PC and no database is used."
              : state.detail || "No database is set."}
        </p>
      </SectionCard>
    </div>
  );
}
