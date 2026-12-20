"use client";

/**
 * Entry gate for /app. It picks one of four screens:
 *  - boot:   the loading screen while setup state is read
 *  - wizard: first-run setup, when setup is not complete
 *  - login:  sign-in, when there is no valid session
 *  - ready:  the workspace, signed in
 */

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { AppLoader } from "@/components/app-loader";
import LoginScreen, { type LoginResult } from "@/components/login-screen";
import SetupWizard from "@/components/setup-wizard";
import { Notice } from "@/components/ui-kit";
import { Button } from "@/components/ui/button";
import Workspace from "@/components/workspace";
import { ApiError, errorMessage, getJson, sendJson } from "@/lib/api";
import { AuthProvider, readToken, writeToken } from "@/lib/auth";
import type { SessionUser } from "@/lib/erp";
import type { SetupInfo, SetupResult } from "@/lib/setup";

type Phase = "boot" | "wizard" | "login" | "ready";

const BOOT_MESSAGES = [
  "Starting local service…",
  "Checking the database connection…",
  "Reading your settings…",
  "Loading the workspace…",
];

export default function AppGate() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [company, setCompany] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    async function boot() {
      setPhase("boot");
      setBootError(null);
      try {
        const setup = await getJson<SetupInfo>("/api/setup");
        if (!live) return;
        setInfo(setup);
        setCompany(setup.company || "");
        setFeatures(setup.features || []);
        if (!setup.complete) {
          setPhase("wizard");
          return;
        }
        const token = readToken();
        if (token) {
          try {
            const me = await getJson<SessionUser>("/api/erp/me");
            if (!live) return;
            if (me && me.id) {
              setUser(me);
              setPhase("ready");
              return;
            }
          } catch (failure) {
            if (failure instanceof ApiError && failure.status === 401) writeToken(null);
          }
        }
        if (live) setPhase("login");
      } catch (failure) {
        if (live) setBootError(errorMessage(failure, "The service did not answer."));
      }
    }
    void boot();
    return () => {
      live = false;
    };
  }, [attempt]);

  const signOut = useCallback(async () => {
    try {
      await sendJson("/api/erp/logout", {});
    } catch {
      // The session may already be gone on the server. Clear it on this PC anyway.
    }
    writeToken(null);
    setUser(null);
    setNotice("You signed out.");
    setPhase("login");
  }, []);

  const enter = useCallback((result: LoginResult) => {
    writeToken(result.token);
    setUser(result.user);
    setNotice(null);
    setPhase("ready");
  }, []);

  const finishSetup = useCallback((result: SetupResult) => {
    writeToken(result.token);
    setUser(result.user);
    if (result.company) setCompany(result.company);
    if (Array.isArray(result.features)) setFeatures(result.features);
    setNotice(null);
    setPhase("ready");
  }, []);

  if (phase === "boot") {
    if (bootError) {
      return (
        <div className="grid h-screen w-full place-items-center bg-background px-4">
          <div className="w-full max-w-md space-y-4 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary text-xs font-bold text-primary-foreground">
              STK
            </span>
            <h1 className="text-lg font-semibold tracking-tight">STK-ADJ cannot reach the service</h1>
            <Notice tone="error" title="The service did not answer">
              {bootError}
              {"\n"}The desktop app starts the service by itself. In a browser, start the backend and try again.
            </Notice>
            <Button onClick={() => setAttempt((value) => value + 1)}>
              <RefreshCw className="size-4" /> Try again
            </Button>
          </div>
        </div>
      );
    }
    return <AppLoader messages={BOOT_MESSAGES} />;
  }

  if (phase === "wizard" && info) {
    return <SetupWizard info={info} onDone={finishSetup} />;
  }

  if (phase === "login" && info) {
    return <LoginScreen info={info} notice={notice} onSignedIn={enter} />;
  }

  if (phase === "ready" && user) {
    return (
      <AuthProvider user={user} company={company} features={features} signOut={signOut}>
        <Workspace />
      </AuthProvider>
    );
  }

  return <AppLoader messages={BOOT_MESSAGES} />;
}
