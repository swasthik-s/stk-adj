"use client";

import { useState } from "react";
import { Eye, EyeOff, LogIn } from "lucide-react";

import { ThemeToggle } from "@/components/theme-toggle";
import { BusyButton, Field, Notice } from "@/components/ui-kit";
import { Input } from "@/components/ui/input";
import { errorMessage, sendJson } from "@/lib/api";
import type { SessionUser } from "@/lib/erp";
import type { SetupInfo } from "@/lib/setup";

export type LoginResult = {
  token: string;
  expires_at?: string;
  user: SessionUser;
};

export default function LoginScreen({
  info,
  notice,
  onSignedIn,
}: {
  info: SetupInfo;
  notice?: string | null;
  onSignedIn: (result: LoginResult) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError("Type your username and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await sendJson<LoginResult>("/api/erp/login", {
        username: username.trim(),
        password,
      });
      onSignedIn(result);
    } catch (failure) {
      setError(errorMessage(failure, "Sign-in failed. Try again."));
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-y-auto bg-background px-4 py-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-70 [background:radial-gradient(600px_circle_at_50%_20%,color-mix(in_oklab,var(--primary)_12%,transparent),transparent_70%)]"
      />
      <div className="absolute right-3 top-3">
        <ThemeToggle />
      </div>
      <div className="relative w-full max-w-sm">
        <div className="mb-5 flex flex-col items-center gap-2 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-primary text-xs font-bold text-primary-foreground shadow-sm">
            STK
          </span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">{info.company || "STK-ADJ ERP"}</h1>
            <p className="text-xs text-muted-foreground">
              Sign in to continue ·{" "}
              {info.mode === "cloud" ? "Cloud database" : "Local database"}
            </p>
          </div>
        </div>

        <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
          {notice ? <Notice tone="info">{notice}</Notice> : null}
          {!info.connected && info.detail ? (
            <Notice tone="warning" title="Database note">
              {info.detail}
            </Notice>
          ) : null}
          <Field label="Username">
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              autoFocus
              placeholder="Your username"
            />
          </Field>
          <Field label="Password">
            <div className="relative">
              <Input
                type={show ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="Your password"
                className="pr-9"
              />
              <button
                type="button"
                onClick={() => setShow((value) => !value)}
                aria-label={show ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </Field>
          {error ? (
            <Notice tone="error" title="Could not sign in">
              {error}
            </Notice>
          ) : null}
          <BusyButton type="submit" busy={busy} className="w-full">
            <LogIn className="size-4" /> Sign in
          </BusyButton>
        </form>

        <p className="mt-4 text-center text-[11px] text-muted-foreground/80">
          Ask an administrator for an account. Each user sees only the modules their role allows.
        </p>
      </div>
    </div>
  );
}
