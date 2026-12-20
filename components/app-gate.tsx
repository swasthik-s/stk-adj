"use client";

/**
 * Entry gate for /app. It picks one of four screens:
 *  - boot:   the loading screen while setup state is read
 *  - wizard: first-run setup, when setup is not complete
 *  - login:  sign-in, when there is no valid session
 *  - ready:  the workspace, signed in
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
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

// A slow first start can make the service answer late. Keep the loader on
// screen and try again for a few seconds before an error is shown.
const BOOT_TRIES = 12;
const BOOT_RETRY_MS = 700;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Fades a screen in, so a step change does not flash on the display. */
function Screen({ children }: { children: ReactNode }) {
  return <div className="min-h-screen w-full animate-in fade-in-0 duration-300">{children}</div>;
}

export default function AppGate() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [company, setCompany] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootStatus, setBootStatus] = useState("Starting the local service…");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    async function boot() {
      setPhase("boot");
      setBootError(null);
      setBootStatus("Starting the local service…");

      let setup: SetupInfo | null = null;
      let lastFailure: unknown = null;
      for (let index = 0; index < BOOT_TRIES; index += 1) {
        try {
          setup = await getJson<SetupInfo>("/api/setup");
          lastFailure = null;
          break;
        } catch (failure) {
          lastFailure = failure;
          // A 404 means a service is there but without this API. Retrying
          // will not change that, so stop at once.
          if (failure instanceof ApiError && failure.status === 404) break;
          if (index === 2 && live) setBootStatus("Waiting for the local service…");
          await delay(BOOT_RETRY_MS);
          if (!live) return;
        }
      }
      if (!live) return;

      if (!setup) {
        const message =
          lastFailure instanceof ApiError && lastFailure.status === 404
            ? "The service answered, but it does not have the setup API. Start the current backend and try again."
            : errorMessage(lastFailure, "The service did not answer.");
        setBootError(message);
        return;
      }

      setInfo(setup);
      setCompany(setup.company || "");
      setFeatures(setup.features || []);
      if (!setup.complete) {
        setPhase("wizard");
        return;
      }

      const token = readToken();
      if (token) {
        setBootStatus("Restoring your session…");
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
      if (live) {
        setBootStatus("Loading your settings…");
        setPhase("login");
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
        <Screen>
          <div className="grid h-screen w-full place-items-center bg-background px-4">
            <div className="w-full max-w-md space-y-4 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary text-xs font-bold text-primary-foreground">
                STK
              </span>
              <h1 className="text-lg font-semibold tracking-tight">STK-ADJ cannot reach the service</h1>
              <Notice tone="error" title="The service did not answer">
                {bootError}
                {"\n"}The desktop app starts the service by itself. In a browser, start the backend with{" "}
                <span className="font-mono">npm run dev</span> and try again.
              </Notice>
              <Button onClick={() => setAttempt((value) => value + 1)}>
                <RefreshCw className="size-4" /> Try again
              </Button>
            </div>
          </div>
        </Screen>
      );
    }
    return (
      <Screen>
        <AppLoader messages={[bootStatus]} />
      </Screen>
    );
  }

  if (phase === "wizard" && info) {
    return (
      <Screen>
        <SetupWizard info={info} onDone={finishSetup} />
      </Screen>
    );
  }

  if (phase === "login" && info) {
    return (
      <Screen>
        <LoginScreen info={info} notice={notice} onSignedIn={enter} />
      </Screen>
    );
  }

  if (phase === "ready" && user) {
    return (
      <Screen>
        <AuthProvider user={user} company={company} features={features} signOut={signOut}>
          <Workspace />
        </AuthProvider>
      </Screen>
    );
  }

  return (
    <Screen>
      <AppLoader messages={[bootStatus]} />
    </Screen>
  );
}
