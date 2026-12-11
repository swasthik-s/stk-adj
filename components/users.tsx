"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useErpStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api";
import { erpGet, erpSend, getToken, setToken } from "@/lib/erp";
import type { SessionUser } from "@/lib/erp";
import type { Row } from "@/lib/intel";

type UserRow = {
  id: string;
  username: string;
  display_name: string;
  role: string;
  active: number;
  created_at: string;
  last_login: string | null;
};

const ROLES = ["admin", "manager", "cashier", "viewer"];

export default function UsersWorkspace() {
  const { status, error, busy, migrating, reload, migrate } = useErpStatus();
  const ready = Boolean(status?.schema_ready);
  const people = useIntel<{ rows: UserRow[]; total: number }>(ready ? "/api/erp/users" : null);

  const [me, setMe] = useState<SessionUser | null>(null);
  const [checked, setChecked] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("manager");
  const [working, setWorking] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      setMe(await erpGet<SessionUser>("/api/erp/me"));
    } catch {
      setMe(null);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    // Read the session after the first paint, so the effect does not set state while it runs.
    const timer = setTimeout(() => void loadMe(), 0);
    return () => clearTimeout(timer);
  }, [loadMe]);

  const total = people.data?.total ?? 0;
  const isSetup = ready && total === 0;
  const canManage = me?.role === "admin";

  async function login() {
    setWorking("login");
    try {
      const result = await erpSend<{ token: string; user: SessionUser }>("/api/erp/login", {
        username,
        password,
      });
      setToken(result.token);
      setMe(result.user);
      setPassword("");
      toast.success(`Signed in as ${result.user.display_name}.`);
      await people.reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The sign-in failed."));
    } finally {
      setWorking(null);
    }
  }

  async function createFirstAdmin() {
    if (!username.trim() || password.length < 8) {
      toast.error("A username and a password of 8 characters or more are required.");
      return;
    }
    setWorking("create");
    try {
      await erpSend("/api/erp/users", {
        username: username.trim(),
        display_name: displayName.trim() || username.trim(),
        password,
        role: "admin",
      });
      const result = await erpSend<{ token: string; user: SessionUser }>("/api/erp/login", {
        username: username.trim(),
        password,
      });
      setToken(result.token);
      setMe(result.user);
      setPassword("");
      toast.success("The first administrator is ready.");
      await Promise.all([people.reload(), reload()]);
    } catch (failure) {
      toast.error(errorMessage(failure, "The account was not created."));
    } finally {
      setWorking(null);
    }
  }

  async function addUser() {
    if (!canManage) {
      toast.error("Only an administrator can add a user.");
      return;
    }
    if (!username.trim() || password.length < 8) {
      toast.error("A username and a password of 8 characters or more are required.");
      return;
    }
    setWorking("add");
    try {
      await erpSend("/api/erp/users", {
        username: username.trim(),
        display_name: displayName.trim() || username.trim(),
        password,
        role,
      });
      toast.success("User added.");
      setUsername("");
      setDisplayName("");
      setPassword("");
      await people.reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The user was not added."));
    } finally {
      setWorking(null);
    }
  }

  async function changeRole(user: UserRow, next: string) {
    setWorking(user.id);
    try {
      await erpSend(`/api/erp/users/${user.id}`, { role: next }, "PATCH");
      toast.success(`${user.username} is now ${next}.`);
      await people.reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The role was not changed."));
    } finally {
      setWorking(null);
    }
  }

  async function toggleActive(user: UserRow) {
    setWorking(user.id);
    try {
      await erpSend(`/api/erp/users/${user.id}`, { active: !user.active }, "PATCH");
      await people.reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "The account was not changed."));
    } finally {
      setWorking(null);
    }
  }

  async function signOut() {
    setWorking("logout");
    try {
      await erpSend("/api/erp/logout", {});
    } catch {
      // The session may already have expired. Clearing the token is enough.
    } finally {
      setToken(null);
      setMe(null);
      setWorking(null);
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard
        title="Users & access"
        description="Local accounts for this node. A password is stored as a salted PBKDF2 hash. A session lasts 12 hours. After the first account exists, every procurement and finance change needs a signed-in user."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {me ? (
              <Badge variant="outline" className="gap-1 border-success/40 bg-success/10 text-success">
                <ShieldCheck className="size-3" />
                {me.display_name} · {me.role}
              </Badge>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                void people.reload();
                void reload();
              }}
            >
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
            {me ? (
              <Button variant="ghost" size="sm" onClick={signOut} disabled={working !== null}>
                {working === "logout" ? <Loader2 className="animate-spin" /> : <LogOut />}
                Sign out
              </Button>
            ) : null}
          </div>
        }
      >
        <ErpGate
          status={status}
          error={error}
          busy={busy}
          needs={["stox_users", "stox_sessions", "stox_audit"]}
          onMigrate={migrate}
          migrating={migrating}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Accounts" value={total} />
            <StatCard label="Active" value={(people.data?.rows ?? []).filter((row) => row.active).length} />
            <StatCard label="Administrators" value={(people.data?.rows ?? []).filter((row) => row.role === "admin").length} />
            <StatCard
              label="This session"
              value={me ? me.role : "Not signed in"}
              note={getToken() ? "Token stored on this PC" : "No token"}
            />
          </div>

          {!checked ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Checking the session…
            </div>
          ) : null}

          {checked && !me ? (
            <div className="space-y-3 rounded-lg border border-border p-4">
              <p className="text-sm font-medium">
                {isSetup ? "Create the first administrator" : "Sign in"}
              </p>
              <p className="text-xs text-muted-foreground">
                {isSetup
                  ? "No account exists on this node. The first account becomes the administrator."
                  : "A signed-in user is needed to approve an order, receive goods or pay an invoice."}
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Username">
                  <Input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    autoComplete="username"
                    className="h-8 w-44 text-xs"
                  />
                </Field>
                {isSetup ? (
                  <Field label="Display name">
                    <Input
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      className="h-8 w-44 text-xs"
                    />
                  </Field>
                ) : null}
                <Field label="Password">
                  <Input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={isSetup ? "new-password" : "current-password"}
                    className="h-8 w-48 text-xs"
                  />
                </Field>
                <Button
                  size="sm"
                  onClick={isSetup ? createFirstAdmin : login}
                  disabled={working !== null}
                >
                  {working === "login" || working === "create" ? (
                    <Loader2 className="animate-spin" />
                  ) : isSetup ? (
                    <UserPlus />
                  ) : (
                    <KeyRound />
                  )}
                  {isSetup ? "Create administrator" : "Sign in"}
                </Button>
              </div>
            </div>
          ) : null}

          {me ? (
            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-xs font-medium">Add a user</p>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Username">
                  <Input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </Field>
                <Field label="Display name">
                  <Input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </Field>
                <Field label="Password">
                  <Input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="h-8 w-44 text-xs"
                  />
                </Field>
                <Field label="Role">
                  <select
                    aria-label="New user role"
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                    className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                  >
                    {ROLES.map((entry) => (
                      <option key={entry} value={entry}>
                        {entry}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button size="sm" onClick={addUser} disabled={working !== null || !canManage}>
                  {working === "add" ? <Loader2 className="animate-spin" /> : <UserPlus />}
                  Add user
                </Button>
              </div>
              {!canManage ? (
                <p className="text-xs text-muted-foreground">
                  Your role can sign in, but only an administrator can add an account.
                </p>
              ) : null}
            </div>
          ) : null}

          <DataTable
            rows={(people.data?.rows ?? []) as unknown as Row[]}
            empty="No account is saved."
            columns={[
              { key: "username", label: "Username" },
              { key: "display_name", label: "Name" },
              {
                key: "role",
                label: "Role",
                render: (row) => {
                  const user = row as unknown as UserRow;
                  if (!canManage) return user.role;
                  return (
                    <select
                      aria-label={`Role of ${user.username}`}
                      value={user.role}
                      disabled={working !== null}
                      onChange={(event) => void changeRole(user, event.target.value)}
                      className="h-7 rounded-md border border-input bg-transparent px-1 text-xs"
                    >
                      {ROLES.map((entry) => (
                        <option key={entry} value={entry}>
                          {entry}
                        </option>
                      ))}
                    </select>
                  );
                },
              },
              {
                key: "active",
                label: "Active",
                render: (row) => {
                  const user = row as unknown as UserRow;
                  return (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canManage || working !== null}
                      onClick={() => void toggleActive(user)}
                    >
                      {user.active ? "Yes" : "No"}
                    </Button>
                  );
                },
              },
              { key: "last_login", label: "Last sign-in", className: "whitespace-nowrap" },
              { key: "created_at", label: "Created", className: "whitespace-nowrap" },
            ]}
          />

          <Notice tone="info" title="What a role can do">
            admin: every action, including users. manager: suppliers, orders, receipts, invoices and
            payments. cashier: sign in and read. viewer: read only. The local service checks the role on
            every write; the button state is only a guide.
          </Notice>
        </ErpGate>
      </SectionCard>
    </div>
  );
}
