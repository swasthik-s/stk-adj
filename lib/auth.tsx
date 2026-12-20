"use client";

/**
 * Session and access for the signed-in user.
 *
 * The app gate fills this after setup or sign-in. Screens read it with
 * useAuth(): the user, the company, the modules they may open and what they
 * may change. A module is open when the company enabled it in setup AND the
 * user role (or custom list) includes it.
 */

import { createContext, useContext, type ReactNode } from "react";

import { MODULE_ORDER } from "@/lib/app-modules";
import type { ModuleId } from "@/lib/app-modules";
import type { SessionUser } from "@/lib/erp";

export type AccessAction = "admin" | "manage" | "write";

export type AuthState = {
  user: SessionUser;
  company: string;
  features: string[];
  /** Modules the user can open (features ∩ user modules), in menu order. */
  modules: ModuleId[];
  can: (action: AccessAction) => boolean;
  canOpen: (id: ModuleId) => boolean;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

/** Where the session token lives. lib/api.ts reads the same key. */
export const TOKEN_KEY = "stox.erp.token";

export function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be blocked in private windows. The session then lasts one page view.
  }
}

export function accessFor(
  user: SessionUser,
  features: string[],
): Pick<AuthState, "modules" | "can" | "canOpen"> {
  const enabled = features.length ? features : MODULE_ORDER;
  const assigned = Array.isArray(user.modules) ? user.modules : MODULE_ORDER;
  const modules = MODULE_ORDER.filter((id) => enabled.includes(id) && assigned.includes(id));
  const actions = Array.isArray(user.actions)
    ? user.actions
    : user.role === "admin"
      ? ["admin", "manage", "write"]
      : user.role === "manager"
        ? ["manage", "write"]
        : user.role === "cashier"
          ? ["write"]
          : [];
  return {
    modules,
    can: (action) => actions.includes(action),
    canOpen: (id) => modules.includes(id),
  };
}

export function AuthProvider({
  user,
  company,
  features,
  signOut,
  children,
}: {
  user: SessionUser;
  company: string;
  features: string[];
  signOut: () => Promise<void>;
  children: ReactNode;
}) {
  const access = accessFor(user, features);
  const value: AuthState = { user, company, features, signOut, ...access };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside the signed-in workspace.");
  }
  return context;
}
