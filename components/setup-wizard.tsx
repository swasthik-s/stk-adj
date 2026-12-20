"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  HardDrive,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Rocket,
  UserRound,
} from "lucide-react";

import { AppLoader } from "@/components/app-loader";
import { BusyButton, Field, Notice } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { errorMessage, sendJson } from "@/lib/api";
import type { ModuleInfo, SetupInfo, SetupPayload, SetupResult, SetupTest } from "@/lib/setup";
import { cn } from "@/lib/utils";

const STEPS = [
  { key: "company", label: "Company", icon: Building2 },
  { key: "database", label: "Database", icon: Database },
  { key: "features", label: "Features", icon: LayoutGrid },
  { key: "admin", label: "Master account", icon: UserRound },
  { key: "review", label: "Finish", icon: Rocket },
] as const;

const USERNAME_RE = /^[a-z0-9._-]{3,80}$/;

function StepDots({ step, onGo }: { step: number; onGo: (index: number) => void }) {
  return (
    <ol className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2">
      {STEPS.map((item, index) => {
        const Icon = item.icon;
        const done = index < step;
        const current = index === step;
        return (
          <li key={item.key} className="flex items-center gap-2">
            <button
              type="button"
              disabled={index > step}
              onClick={() => onGo(index)}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                current && "border-primary bg-primary text-primary-foreground",
                done && "border-primary/40 bg-primary/10 text-foreground",
                !current && !done && "border-border text-muted-foreground",
                index <= step ? "cursor-pointer" : "cursor-default",
              )}
            >
              {done ? <Check className="size-3.5" /> : <Icon className="size-3.5" />}
              <span className="hidden sm:inline">{item.label}</span>
              <span className="sm:hidden">{index + 1}</span>
            </button>
            {index < STEPS.length - 1 ? <span className="h-px w-3 bg-border" aria-hidden /> : null}
          </li>
        );
      })}
    </ol>
  );
}

export default function SetupWizard({
  info,
  onDone,
}: {
  info: SetupInfo;
  onDone: (result: SetupResult) => void;
}) {
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState(info.company || "");
  const [mode, setMode] = useState<"local" | "cloud">(info.mode === "cloud" ? "cloud" : "local");
  const [uri, setUri] = useState(info.uri || "");
  const [test, setTest] = useState<SetupTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [features, setFeatures] = useState<string[]>(info.features);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const groups = useMemo(() => {
    const out: { group: string; items: ModuleInfo[] }[] = [];
    for (const item of info.catalog) {
      const last = out[out.length - 1];
      if (last && last.group === item.group) last.items.push(item);
      else out.push({ group: item.group, items: [item] });
    }
    return out;
  }, [info.catalog]);

  function chooseMode(next: "local" | "cloud") {
    setMode(next);
    setTest(null);
    setError(null);
  }

  async function runTest() {
    setTesting(true);
    setError(null);
    setTest(null);
    try {
      const result = await sendJson<SetupTest>("/api/setup/test", {
        mode,
        uri: mode === "cloud" ? uri.trim() : undefined,
      });
      setTest(result);
    } catch (failure) {
      setTest({ ok: false, detail: errorMessage(failure, "The connection test failed.") });
    } finally {
      setTesting(false);
    }
  }

  function toggleFeature(id: string, on: boolean) {
    setFeatures((current) =>
      on ? Array.from(new Set([...current, id])) : current.filter((item) => item !== id),
    );
  }

  function toggleGroup(items: ModuleInfo[], on: boolean) {
    const ids = items.map((item) => item.id);
    setFeatures((current) =>
      on ? Array.from(new Set([...current, ...ids])) : current.filter((item) => !ids.includes(item)),
    );
  }

  function validate(current: number): string | null {
    if (current === 0 && !company.trim()) return "Add your company name.";
    if (current === 1) {
      if (mode === "cloud" && !uri.trim()) return "Add the cloud connection string.";
      if (!test?.ok) return "Test the database connection before you continue.";
    }
    if (current === 2 && features.length === 0) return "Switch on at least one feature.";
    if (current === 3) {
      if (!USERNAME_RE.test(username.trim().toLowerCase())) {
        return "The master username needs 3-80 letters, numbers, dot, dash or underscore.";
      }
      if (password.length < 8) return "The master password needs at least 8 characters.";
      if (password !== confirm) return "The two passwords are not the same.";
    }
    return null;
  }

  function next() {
    const problem = validate(step);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setStep((value) => Math.min(value + 1, STEPS.length - 1));
  }

  function back() {
    setError(null);
    setStep((value) => Math.max(value - 1, 0));
  }

  function goTo(index: number) {
    if (index > step) return;
    setError(null);
    setStep(index);
  }

  async function finish() {
    setError(null);
    setSubmitting(true);
    try {
      const payload: SetupPayload = {
        company: company.trim(),
        mode,
        uri: mode === "cloud" ? uri.trim() : undefined,
        features,
        admin: {
          username: username.trim().toLowerCase(),
          display_name: displayName.trim(),
          password,
        },
      };
      const result = await sendJson<SetupResult>("/api/setup/complete", payload);
      onDone(result);
    } catch (failure) {
      setError(errorMessage(failure, "Setup could not finish. Check the details and try again."));
      setSubmitting(false);
    }
  }

  if (submitting) {
    return (
      <AppLoader
        title="Setting up your ERP"
        messages={[
          "Saving your settings…",
          "Building the database tables…",
          "Creating the master account…",
          "Signing you in…",
        ]}
      />
    );
  }

  return (
    <div className="relative h-screen w-full overflow-y-auto bg-background">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-64 opacity-70 [background:radial-gradient(600px_circle_at_50%_0%,color-mix(in_oklab,var(--primary)_12%,transparent),transparent_70%)]"
      />
      <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:py-10">
        <header className="flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-primary text-xs font-bold text-primary-foreground">
              STK
            </span>
            <div className="text-left">
              <div className="text-base font-semibold leading-tight tracking-tight">STK-ADJ ERP</div>
              <div className="text-xs text-muted-foreground">First-time setup</div>
            </div>
          </div>
          <h1 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
            {step === 0 ? "Welcome. Let's set up your workspace." : STEPS[step].label}
          </h1>
          <p className="max-w-xl text-sm text-muted-foreground">
            {step === 0
              ? "This takes about a minute. You choose where the data lives, which features to switch on, and the master sign-in."
              : step === 1
                ? "Choose where this PC keeps its data. You can change this later in Database."
                : step === 2
                  ? "Pick the modules your team needs. You can change them later, and each user sees only what their role allows."
                  : step === 3
                    ? "The master account is the administrator. It can add users, change access and open every feature you switched on."
                    : "Check the choices below. Press Finish setup to build the tables and sign in."}
          </p>
        </header>

        <StepDots step={step} onGo={goTo} />

        <section className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
          {step === 0 ? (
            <div className="space-y-4">
              <Field label="Company name" hint="Shown in the app header and on printed labels.">
                <Input
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                  placeholder="e.g. Stox Trading LLC"
                  maxLength={120}
                  autoFocus
                />
              </Field>
              <ol className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                {STEPS.slice(1).map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.key} className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/30 p-2.5">
                      <Icon className="mt-0.5 size-4 shrink-0 text-foreground" />
                      <span>
                        <span className="font-medium text-foreground">
                          {index + 2}. {item.label}
                        </span>
                        <span className="block text-xs">
                          {item.key === "database"
                            ? "Local PostgreSQL on this PC, or a Supabase cloud database."
                            : item.key === "features"
                              ? "Turn modules on or off for this company."
                              : item.key === "admin"
                                ? "Username and password for the first administrator."
                                : "Build the tables and open the workspace."}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => chooseMode("local")}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    mode === "local"
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "border-border hover:border-foreground/30",
                  )}
                >
                  <div className="flex items-center gap-2 font-medium">
                    <HardDrive className="size-4" /> Local database
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Keeps data on this PC in local PostgreSQL. Fast, and it works with no internet.
                  </p>
                  <p className={cn("mt-1.5 text-xs", info.local.running ? "text-success" : "text-muted-foreground")}>
                    {info.local.detail}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => chooseMode("cloud")}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    mode === "cloud"
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "border-border hover:border-foreground/30",
                  )}
                >
                  <div className="flex items-center gap-2 font-medium">
                    <Cloud className="size-4" /> Cloud database
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Uses a Supabase PostgreSQL database. Local changes sync to the cloud for backup and other PCs.
                  </p>
                  <p className="mt-1.5 text-xs text-muted-foreground">Needs the PostgreSQL connection string.</p>
                </button>
              </div>

              {mode === "cloud" ? (
                <Field
                  label="Connection string"
                  hint="Format: postgresql://USER:PASSWORD@HOST:5432/postgres — copy it from Supabase: Connect → Session pooler or Direct."
                >
                  <Input
                    value={uri}
                    onChange={(event) => {
                      setUri(event.target.value);
                      setTest(null);
                    }}
                    placeholder="postgresql://postgres.xxxx:password@aws-0-region.pooler.supabase.com:5432/postgres"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono text-xs"
                  />
                </Field>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" onClick={() => void runTest()} disabled={testing}>
                  {testing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  Test connection
                </Button>
                {test?.ok ? (
                  <span className="text-sm text-success">{test.detail || "Connected."}</span>
                ) : null}
              </div>
              {test && !test.ok ? (
                <Notice tone="error" title="Connection failed">
                  {test.detail}
                </Notice>
              ) : null}
              {mode === "local" && !info.local.installed ? (
                <Notice tone="warning" title="Local PostgreSQL is not installed on this PC">
                  The desktop installer includes it. If you use the browser only, choose Cloud instead.
                </Notice>
              ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">
                  {features.length} of {info.catalog.length} features on
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setFeatures(info.catalog.map((item) => item.id))}
                  >
                    Select all
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setFeatures([])}>
                    Clear all
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {groups.map(({ group, items }) => {
                  const on = items.filter((item) => features.includes(item.id)).length;
                  const all = on === items.length;
                  return (
                    <div key={group} className="rounded-lg border border-border p-3">
                      <label className="flex cursor-pointer items-center justify-between gap-2 pb-2">
                        <span className="text-sm font-medium">{group}</span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          {on}/{items.length}
                          <Checkbox
                            checked={all ? true : on > 0 ? "indeterminate" : false}
                            onCheckedChange={(value) => toggleGroup(items, value === true)}
                            aria-label={`Toggle all ${group} features`}
                          />
                        </span>
                      </label>
                      <div className="grid gap-1.5">
                        {items.map((item) => (
                          <label
                            key={item.id}
                            className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/50"
                          >
                            <Checkbox
                              checked={features.includes(item.id)}
                              onCheckedChange={(value) => toggleFeature(item.id, value === true)}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                Administrators and managers still see the Users, Database and other administration tools only when
                their role allows it.
              </p>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-4">
              {info.has_users ? (
                <Notice tone="info" title="Existing accounts found">
                  This database already has accounts. If you type an existing username, setup resets that account
                  to Administrator with the password you choose here.
                </Notice>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Master username" hint="3-80 letters, numbers, dot, dash or underscore.">
                  <Input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="e.g. admin"
                    autoComplete="username"
                    autoFocus
                  />
                </Field>
                <Field label="Display name" hint="Optional. Shown on actions and audit rows.">
                  <Input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="Administrator"
                    maxLength={120}
                  />
                </Field>
                <Field label="Password" hint="At least 8 characters.">
                  <Input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                  />
                </Field>
                <Field label="Repeat password">
                  <Input
                    type="password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    autoComplete="new-password"
                  />
                </Field>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border p-3">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Company</dt>
                  <dd className="mt-1 font-medium">{company.trim() || "—"}</dd>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Database</dt>
                  <dd className="mt-1 font-medium">
                    {mode === "local" ? "Local PostgreSQL on this PC" : "Cloud — Supabase PostgreSQL"}
                  </dd>
                  {mode === "cloud" && uri.trim() ? (
                    <dd className="mt-1 break-all font-mono text-xs text-muted-foreground">
                      {uri.trim().replace(/:\/\/([^:@/]+):[^@]*@/, "://$1:***@")}
                    </dd>
                  ) : null}
                  {test?.ok && test.detail ? (
                    <dd className="mt-1 text-xs text-success">{test.detail}</dd>
                  ) : null}
                </div>
                <div className="rounded-lg border border-border p-3">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Features</dt>
                  <dd className="mt-1 font-medium">{features.length} modules switched on</dd>
                  <dd className="mt-1 text-xs text-muted-foreground">
                    {features
                      .map((id) => info.catalog.find((item) => item.id === id)?.label || id)
                      .join(", ")}
                  </dd>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">Master account</dt>
                  <dd className="mt-1 font-medium">{username.trim().toLowerCase()}</dd>
                  <dd className="mt-1 text-xs text-muted-foreground">
                    {displayName.trim() || "Administrator"} · all features · full access
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-muted-foreground">
                Finish setup builds the database tables, saves the master account and signs you in. You can add
                more users and change features later in Users &amp; access and Settings.
              </p>
            </div>
          ) : null}

          {error ? (
            <div className="mt-4">
              <Notice tone="error" title="Check this">
                {error}
              </Notice>
            </div>
          ) : null}
        </section>

        <footer className="flex items-center justify-between gap-3">
          <Button type="button" variant="ghost" onClick={back} disabled={step === 0}>
            <ChevronLeft className="size-4" /> Back
          </Button>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {step < STEPS.length - 1 ? `Step ${step + 1} of ${STEPS.length}` : "Ready to finish"}
          </div>
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={next}>
              Next <ChevronRight className="size-4" />
            </Button>
          ) : (
            <BusyButton type="button" busy={submitting} onClick={() => void finish()}>
              <Rocket className="size-4" /> Finish setup
            </BusyButton>
          )}
        </footer>

        <p className="pb-2 text-center text-[11px] text-muted-foreground/80">
          The master password is stored as a salted hash. Setup never sends it anywhere else.
        </p>
      </div>
    </div>
  );
}
