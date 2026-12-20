"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, UserRound } from "lucide-react";

import { BusyButton, EmptyState, Field, Notice, SectionCard, TableSkeleton } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiJson, errorMessage, getJson, sendJson } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ROLE_LABELS, type Role } from "@/lib/erp";
import type { SetupInfo } from "@/lib/setup";
import { cn } from "@/lib/utils";

type UserRow = {
  id: string;
  username: string;
  display_name: string;
  role: string;
  active: number | boolean;
  created_at?: string | null;
  last_login?: string | null;
  modules?: string[];
  custom_modules?: boolean;
};

type UsersResponse = { rows: UserRow[]; total: number };

const ROLES: Role[] = ["admin", "manager", "cashier", "viewer"];

const ROLE_HINTS: Record<Role, string> = {
  admin: "Full access: every module, user management, database and settings.",
  manager: "Runs the business: all modules except Users and Database. Can manage master data and settings.",
  cashier: "Day-to-day work: catalogue, orders, labels, procurement and reports. Can save operational records.",
  viewer: "Read-only. Sees reports, stock checks and operations data. Cannot change anything.",
};

function formatWhen(value?: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role as Role] ?? role;
}

function groupCatalog(catalog: SetupInfo["catalog"]): { group: string; items: SetupInfo["catalog"] }[] {
  const out: { group: string; items: SetupInfo["catalog"] }[] = [];
  for (const item of catalog) {
    const last = out[out.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else out.push({ group: item.group, items: [item] });
  }
  return out;
}

function UserDialog({
  user,
  selfId,
  setup,
  enabledFeatures,
  onClose,
  onSaved,
}: {
  user: UserRow | null;
  selfId: string;
  setup: SetupInfo | null;
  enabledFeatures: string[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isEdit = user !== null;
  const isSelf = user?.id === selfId;
  const defaults = setup?.roles ?? {};
  const catalog = setup?.catalog ?? [];
  const features = enabledFeatures.length ? enabledFeatures : catalog.map((item) => item.id);
  const visibleCatalog = useMemo(
    () => catalog.filter((item) => features.includes(item.id)),
    [catalog, features],
  );
  const groups = useMemo(() => groupCatalog(visibleCatalog), [visibleCatalog]);

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [role, setRole] = useState<Role>((user?.role as Role) ?? "viewer");
  const [active, setActive] = useState(Boolean(user ? user.active : true));
  const [custom, setCustom] = useState(Boolean(user?.custom_modules));
  const [picked, setPicked] = useState<string[]>(() =>
    user?.custom_modules && user?.modules ? user.modules : (defaults[(user?.role as Role) ?? "viewer"] ?? []),
  );
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roleDefault = defaults[role] ?? [];
  const defaultVisible = roleDefault.filter((id) => features.includes(id));

  function changeRole(next: Role) {
    setRole(next);
    if (!custom) setPicked(defaults[next] ?? []);
  }

  function toggleCustom(on: boolean) {
    setCustom(on);
    if (on) setPicked(defaults[role] ?? []);
  }

  function toggleModule(id: string, on: boolean) {
    setPicked((list) => (on ? Array.from(new Set([...list, id])) : list.filter((item) => item !== id)));
  }

  function toggleGroup(ids: string[], on: boolean) {
    setPicked((list) =>
      on ? Array.from(new Set([...list, ...ids])) : list.filter((item) => !ids.includes(item)),
    );
  }

  async function save() {
    setError(null);
    const cleanUsername = username.trim().toLowerCase();
    if (!isEdit && !/^[a-z0-9._-]{3,80}$/.test(cleanUsername)) {
      setError("The username needs 3-80 letters, numbers, dot, dash or underscore.");
      return;
    }
    if (password && password.length < 8) {
      setError("The password needs at least 8 characters.");
      return;
    }
    if (!isEdit && !password) {
      setError("Add a password for the new user.");
      return;
    }
    if (custom && picked.length === 0) {
      setError("Pick at least one module for the custom list, or switch back to the role default.");
      return;
    }
    setBusy(true);
    try {
      if (!isEdit) {
        await sendJson<UserRow>("/api/erp/users", {
          username: cleanUsername,
          display_name: displayName.trim() || cleanUsername,
          role,
          password,
          modules: custom ? picked : null,
        });
        onSaved(`User ${cleanUsername} added.`);
        return;
      }
      const payload: Record<string, unknown> = {};
      if (displayName.trim() && displayName.trim() !== user.display_name) {
        payload.display_name = displayName.trim();
      }
      if (password) payload.password = password;
      if (!isSelf) {
        if (role !== user.role) payload.role = role;
        if (active !== Boolean(user.active)) payload.active = active;
        if (custom !== Boolean(user.custom_modules) || (custom && JSON.stringify(picked) !== JSON.stringify(user.modules ?? []))) {
          payload.modules = custom ? picked : null;
        }
      }
      if (!Object.keys(payload).length) {
        onClose();
        return;
      }
      await apiJson<{ ok: boolean }>(`/api/erp/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      onSaved(`Saved ${user.username}.`);
    } catch (failure) {
      setError(errorMessage(failure, "The user could not be saved."));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? <Pencil className="size-4" /> : <Plus className="size-4" />}
            {isEdit ? `Edit ${user.display_name || user.username}` : "Add user"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change the name, role, access, active state or password. Changes apply at the next sign-in."
              : "Create an account. The role sets what the user may open; a custom list can add or remove modules."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!isEdit ? (
            <Field label="Username" hint="Lowercase letters, numbers, dot, dash or underscore. Used to sign in.">
              <Input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="e.g. ahmed.k"
                autoComplete="off"
                autoFocus
              />
            </Field>
          ) : null}
          <Field label="Display name" hint="Shown on the account menu and audit rows.">
            <Input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder={isEdit ? user.username : "e.g. Ahmed Khan"}
              maxLength={120}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role">
              <Select value={role} onValueChange={(value) => changeRole(value as Role)} disabled={isSelf}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pick a role" />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {ROLE_LABELS[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={isEdit ? "New password" : "Password"} hint={isEdit ? "Leave empty to keep the current password." : "At least 8 characters."}>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={isEdit ? "Unchanged" : "At least 8 characters"}
                  autoComplete="new-password"
                  className="pl-8"
                />
              </div>
            </Field>
          </div>

          <p className="text-xs text-muted-foreground">{ROLE_HINTS[role]}</p>
          {isSelf ? (
            <Notice tone="info">This is your own account. You cannot change your own role or active state.</Notice>
          ) : null}

          <div className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">Module access</div>
                <div className="text-xs text-muted-foreground">
                  {custom
                    ? `Custom list: ${picked.length} module${picked.length === 1 ? "" : "s"}.`
                    : `Role default for ${ROLE_LABELS[role]}: ${defaultVisible.length} module${defaultVisible.length === 1 ? "" : "s"} of ${visibleCatalog.length} switched on.`}
                </div>
              </div>
              <label className={cn("flex items-center gap-2 text-sm", isSelf && "opacity-60")}>
                <Switch checked={custom} onCheckedChange={toggleCustom} disabled={isSelf} />
                Custom list
              </label>
            </div>

            {!custom ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {defaultVisible
                  .map((id) => visibleCatalog.find((item) => item.id === id)?.label || id)
                  .join(", ") || "No modules in this role default."}
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSelf}
                    onClick={() => setPicked(defaultVisible)}
                  >
                    Role default
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSelf}
                    onClick={() => setPicked(visibleCatalog.map((item) => item.id))}
                  >
                    All modules
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={isSelf} onClick={() => setPicked([])}>
                    Clear
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {groups.map(({ group, items }) => {
                    const on = items.filter((item) => picked.includes(item.id)).length;
                    const all = on === items.length;
                    return (
                      <div key={group} className="rounded-md border border-border/70 p-2.5">
                        <label className="flex cursor-pointer items-center justify-between gap-2 pb-1.5">
                          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{group}</span>
                          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            {on}/{items.length}
                            <Checkbox
                              checked={all ? true : on > 0 ? "indeterminate" : false}
                              disabled={isSelf}
                              onCheckedChange={(value) => toggleGroup(items.map((item) => item.id), value === true)}
                              aria-label={`Toggle all ${group} modules`}
                            />
                          </span>
                        </label>
                        <div className="grid gap-1">
                          {items.map((item) => (
                            <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/50">
                              <Checkbox
                                checked={picked.includes(item.id)}
                                disabled={isSelf}
                                onCheckedChange={(value) => toggleModule(item.id, value === true)}
                              />
                              <span>{item.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Modules switched off for the company stay hidden for every user.
                </p>
              </div>
            )}
          </div>

          {isEdit && !isSelf ? (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <span>
                <span className="block text-sm font-medium">Account is active</span>
                <span className="block text-xs text-muted-foreground">
                  Switch off to block sign-in. Sessions on this user end at once.
                </span>
              </span>
              <Switch checked={active} onCheckedChange={setActive} />
            </label>
          ) : null}

          {error ? (
            <Notice tone="error" title="Check this">
              {error}
            </Notice>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <BusyButton type="button" busy={busy} onClick={() => void save()}>
            {isEdit ? "Save changes" : "Add user"}
          </BusyButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function UsersWorkspace() {
  const { user: currentUser, features } = useAuth();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [editor, setEditor] = useState<{ user: UserRow | null } | null>(null);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getJson<UsersResponse>("/api/erp/users");
      setRows(Array.isArray(data.rows) ? data.rows : []);
    } catch (failure) {
      setError(errorMessage(failure, "The user list could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  useEffect(() => {
    let live = true;
    getJson<SetupInfo>("/api/setup")
      .then((data) => {
        if (live) setSetup(data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((row) => Boolean(row.active)).length;
    const admins = rows.filter((row) => row.role === "admin" && Boolean(row.active)).length;
    return { total, active, admins };
  }, [rows]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <SectionCard
        title="Users & access"
        description="Add accounts, assign a role and decide which modules each person can open. The backend checks these rules on every change."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setVersion((value) => value + 1)} disabled={loading}>
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} /> Refresh
            </Button>
            <Button size="sm" onClick={() => setEditor({ user: null })}>
              <Plus className="size-3.5" /> Add user
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className="gap-1.5">
            <UserRound className="size-3" /> {stats.total} user{stats.total === 1 ? "" : "s"}
          </Badge>
          <Badge variant="outline" className="gap-1.5 border-success/40 bg-success/10 text-success">
            <span className="size-1.5 rounded-full bg-success" /> {stats.active} active
          </Badge>
          <Badge variant="outline" className="gap-1.5">
            <ShieldCheck className="size-3" /> {stats.admins} administrator{stats.admins === 1 ? "" : "s"}
          </Badge>
          <span className="text-muted-foreground">
            You are signed in as {currentUser.display_name || currentUser.username} ({roleLabel(currentUser.role)}).
          </span>
        </div>

        {notice ? (
          <div className="mt-3">
            <Notice tone="success">{notice}</Notice>
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="error" title="Could not load users">
              {error}
            </Notice>
          </div>
        ) : null}

        <div className="mt-3">
          {loading && !rows.length ? (
            <TableSkeleton rows={5} columns={6} />
          ) : rows.length === 0 && !error ? (
            <EmptyState>No user accounts yet. Press Add user to create the first one.</EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Module access</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last sign-in</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const active = Boolean(row.active);
                    const moduleCount = Array.isArray(row.modules) ? row.modules.length : 0;
                    const self = row.id === currentUser.id;
                    const label = roleLabel(row.role);
                    return (
                      <TableRow key={row.id} className={cn(!active && "opacity-60")}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold">
                              {initials(row.display_name || row.username) || "?"}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                                {row.display_name || row.username}
                                {self ? (
                                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                                    You
                                  </Badge>
                                ) : null}
                              </div>
                              <div className="truncate text-xs text-muted-foreground">@{row.username}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn(row.role === "admin" && "border-primary/40 bg-primary/10")}>
                            {label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="text-sm">
                            {moduleCount} module{moduleCount === 1 ? "" : "s"}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {row.custom_modules ? "Custom list" : "Role default"}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              active
                                ? "border-success/40 bg-success/10 text-success"
                                : "border-destructive/40 bg-destructive/10 text-destructive",
                            )}
                          >
                            {active ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatWhen(row.last_login)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button variant="outline" size="sm" onClick={() => setEditor({ user: row })}>
                            <Pencil className="size-3.5" /> Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-2 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground sm:grid-cols-2">
          {ROLES.map((item) => (
            <div key={item} className="flex items-start gap-2">
              <Badge variant="outline" className="shrink-0">
                {ROLE_LABELS[item]}
              </Badge>
              <span>{ROLE_HINTS[item]}</span>
            </div>
          ))}
        </div>
      </SectionCard>

      {editor ? (
        <UserDialog
          key={editor.user?.id ?? "new"}
          user={editor.user}
          selfId={currentUser.id}
          setup={setup}
          enabledFeatures={features}
          onClose={() => setEditor(null)}
          onSaved={(message) => {
            setEditor(null);
            setNotice(message);
            setVersion((value) => value + 1);
          }}
        />
      ) : null}
    </div>
  );
}
