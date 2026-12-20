"use client";

import * as React from "react";
import {
  Check,
  ChevronDown,
  CornerDownLeft,
  Info,
  Keyboard,
  Search,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { MODULE_ORDER, MODULES, moduleShortcutKey } from "@/lib/app-modules";
import type { ModuleId, ModuleMeta, NavGroup } from "@/lib/app-modules";
import type { DesktopUpdateState } from "@/lib/desktop-printers";
import { cn } from "@/lib/utils";

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded border border-border bg-muted px-1 font-mono text-[10px] leading-none text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

function ShortcutHint({ accelerator }: { accelerator?: string }) {
  if (!accelerator) return null;
  return (
    <DropdownMenuShortcut className="flex items-center gap-1 pl-4 text-[11px] tracking-normal">
      {accelerator.split("+").map((key, index) => (
        <React.Fragment key={`${key}-${index}`}>
          {index > 0 ? <span className="text-muted-foreground/50">+</span> : null}
          {key}
        </React.Fragment>
      ))}
    </DropdownMenuShortcut>
  );
}

function ModuleMenuItem({
  item,
  active,
  onSelect,
}: {
  item: ModuleMeta;
  active: boolean;
  onSelect: (id: ModuleId) => void;
}) {
  const Icon = item.icon;
  return (
    <DropdownMenuItem onSelect={() => onSelect(item.id)} className="gap-2 py-1.5">
      <Icon className="size-4" />
      <span className="flex-1 truncate">{item.label}</span>
      {active ? <Check className="size-3.5 text-foreground" /> : null}
      <ShortcutHint accelerator={item.accelerator} />
    </DropdownMenuItem>
  );
}

const MENU_TRIGGER =
  "h-7 gap-1.5 px-2 text-[13px] font-normal text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground data-[state=open]:bg-sidebar-accent data-[state=open]:text-foreground";

export function AppMenuBar({
  active,
  groups,
  onSelect,
  onCommands,
  onShortcuts,
  onAbout,
  right,
}: {
  active: ModuleId;
  groups: NavGroup[];
  onSelect: (id: ModuleId) => void;
  onCommands: () => void;
  onShortcuts: () => void;
  onAbout: () => void;
  right?: React.ReactNode;
}) {
  const activeGroup = groups.find((group) => group.items.some((item) => item.id === active))?.group;

  return (
    <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-sidebar px-2 text-sidebar-foreground">
      <button
        type="button"
        onClick={() => onSelect("overview")}
        className="mr-1 flex h-7 shrink-0 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
        aria-label="STK-ADJ home"
      >
        <span className="grid size-5 place-items-center rounded bg-brand text-[9px] font-semibold text-[#12110f]">
          SA
        </span>
        <span className="text-[13px] font-semibold tracking-tight">STK-ADJ</span>
      </button>

      <nav className="hidden items-center md:flex" aria-label="Application menu">
        {groups.map((group) => {
          const GroupIcon = group.icon;
          const current = activeGroup === group.group;
          return (
          <DropdownMenu key={group.group}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  MENU_TRIGGER,
                  current && "bg-sidebar-accent/60 text-foreground shadow-[inset_0_-2px_0_0_var(--primary)]",
                )}
              >
                <GroupIcon className="size-3.5 opacity-70" />
                {group.group}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuLabel className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                {group.group}
              </DropdownMenuLabel>
              {group.items.map((item) => (
                <ModuleMenuItem key={item.id} item={item} active={item.id === active} onSelect={onSelect} />
              ))}
              {group.group === "Workspace" ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onCommands} className="gap-2 py-1.5">
                    <Search className="size-4" />
                    <span className="flex-1">Command palette</span>
                    <ShortcutHint accelerator="Ctrl+K" />
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          );
        })}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={MENU_TRIGGER}>
              Help
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuItem onSelect={onCommands} className="gap-2 py-1.5">
              <Search className="size-4" />
              <span className="flex-1">Command palette</span>
              <ShortcutHint accelerator="Ctrl+K" />
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onShortcuts} className="gap-2 py-1.5">
              <Keyboard className="size-4" />
              <span className="flex-1">Keyboard shortcuts</span>
              <ShortcutHint accelerator="Ctrl+/" />
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onAbout} className="gap-2 py-1.5">
              <Info className="size-4" />
              <span className="flex-1">About STK-ADJ</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs md:hidden">
            Menu
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {groups.map((group, index) => (
            <React.Fragment key={group.group}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuLabel className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                {group.group}
              </DropdownMenuLabel>
              {group.items.map((item) => (
                <ModuleMenuItem key={item.id} item={item} active={item.id === active} onSelect={onSelect} />
              ))}
            </React.Fragment>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onShortcuts} className="gap-2 py-1.5">
            <Keyboard className="size-4" />
            <span className="flex-1">Keyboard shortcuts</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onAbout} className="gap-2 py-1.5">
            <Info className="size-4" />
            <span className="flex-1">About STK-ADJ</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">{right}</div>
    </header>
  );
}

type PaletteEntry = { item: ModuleMeta; group: string; score: number };

export function CommandPalette({
  open,
  onOpenChange,
  groups,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: NavGroup[];
  onSelect: (id: ModuleId) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [cursor, setCursor] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const entries = React.useMemo<PaletteEntry[]>(() => {
    const all = groups.flatMap((group) => group.items.map((item) => ({ item, group: group.group })));
    const needle = query.trim().toLowerCase();
    if (!needle) return all.map((entry) => ({ ...entry, score: 0 }));
    return all
      .map((entry) => {
        const label = entry.item.label.toLowerCase();
        const haystack = `${label} ${entry.item.title} ${entry.item.description} ${entry.group}`.toLowerCase();
        const score = label.startsWith(needle) ? 0 : label.includes(needle) ? 1 : haystack.includes(needle) ? 2 : -1;
        return { ...entry, score };
      })
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => a.score - b.score || a.item.label.localeCompare(b.item.label));
  }, [groups, query]);

  const activeIndex = entries.length === 0 ? -1 : Math.min(cursor, entries.length - 1);

  function choose(id: ModuleId) {
    onOpenChange(false);
    onSelect(id);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      setQuery("");
      setCursor(0);
    }
    onOpenChange(next);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setCursor((value) => (Math.min(value, entries.length - 1) + step + entries.length) % entries.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries[activeIndex];
      if (entry) choose(entry.item.id);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden p-0 sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search workspaces and jump to them without the mouse.
        </DialogDescription>
        <div className="flex items-center gap-2.5 border-b border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search workspaces and settings"
            spellCheck={false}
            aria-label="Search workspaces"
            className="h-11 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div className="max-h-[320px] overflow-y-auto p-1.5" role="listbox" aria-label="Workspaces">
          {entries.map((entry, index) => {
            const Icon = entry.item.icon;
            const isActive = index === activeIndex;
            return (
              <button
                key={entry.item.id}
                type="button"
                role="option"
                aria-selected={isActive}
                onMouseMove={() => setCursor(index)}
                onClick={() => choose(entry.item.id)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none",
                  isActive ? "bg-accent text-accent-foreground" : "text-foreground/80",
                )}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{entry.item.label}</span>
                {entry.item.accelerator ? <span className="text-[11px] text-muted-foreground">{entry.item.accelerator}</span> : null}
                <span className="w-20 shrink-0 truncate text-right text-[11px] text-muted-foreground">{entry.group}</span>
              </button>
            );
          })}
          {entries.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">No workspace matches “{query}”.</p>
          ) : null}
        </div>
        <div className="flex items-center gap-3 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            navigate
          </span>
          <span className="flex items-center gap-1">
            <CornerDownLeft className="size-3" />
            open
          </span>
          <span className="ml-auto flex items-center gap-1">
            <Kbd>Ctrl</Kbd>
            <Kbd>K</Kbd>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutRow({ keys, label }: { keys: string[]; label: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-2 py-1.5">
      <span className="min-w-0 truncate text-sm text-muted-foreground">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        {keys.map((key, index) => (
          <React.Fragment key={`${key}-${index}`}>
            {index > 0 ? <span className="text-[10px] text-muted-foreground/50">+</span> : null}
            <Kbd className="h-5 px-1.5">{key}</Kbd>
          </React.Fragment>
        ))}
      </span>
    </div>
  );
}

export function ShortcutSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const workspaces = MODULE_ORDER.map((id) => MODULES[id]).filter((module) => module.accelerator);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Keyboard className="size-4" />
            Keyboard shortcuts
          </DialogTitle>
          <DialogDescription>Move around the app without the mouse.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <section className="space-y-0.5">
            <h3 className="px-2 pb-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              Application
            </h3>
            <ShortcutRow keys={["Ctrl", "K"]} label="Command palette" />
            <ShortcutRow keys={["Ctrl", "/"]} label="Keyboard shortcuts" />
            <ShortcutRow keys={["Ctrl", "Shift", "L"]} label="Toggle light and dark theme" />
            <ShortcutRow keys={["Esc"]} label="Close the active dialog" />
          </section>
          <section className="space-y-0.5">
            <h3 className="px-2 pb-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
              Navigation
            </h3>
            <ShortcutRow keys={["Alt", "←"]} label="Previous workspace" />
            <ShortcutRow keys={["Alt", "→"]} label="Next workspace" />
            {workspaces.map((module) => (
              <ShortcutRow
                key={module.id}
                keys={(module.accelerator ?? "").split("+")}
                label={module.label}
              />
            ))}
          </section>
        </div>
        <p className="text-xs text-muted-foreground">
          Workspace shortcuts pause while you type in a field. Ctrl+K, Ctrl+/ and Ctrl+, keep working everywhere.
        </p>
      </DialogContent>
    </Dialog>
  );
}

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const updates = typeof window !== "undefined" ? window.stkDesktop?.updates : undefined;
  const [update, setUpdate] = React.useState<DesktopUpdateState | null>(null);
  const [updateBusy, setUpdateBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open || !updates) return;
    let alive = true;
    void updates.state().then((result) => {
      if (alive && result.ok) setUpdate(result.state);
    });
    const stop = updates.onState((state) => {
      if (alive) setUpdate(state);
    });
    return () => {
      alive = false;
      stop();
    };
  }, [open, updates]);

  async function checkUpdate() {
    if (!updates) return;
    setUpdateBusy(true);
    try {
      const result = await updates.check();
      setUpdate(result.state);
    } finally {
      setUpdateBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-sm">
            <span className="grid size-7 place-items-center rounded-md bg-foreground text-[10px] font-semibold text-background">
              SA
            </span>
            STK-ADJ
          </DialogTitle>
          <DialogDescription>
            Inventory operations workspace for document conversion, masterlist auditing and stock adjustments.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-y-2 text-xs">
          <dt className="text-muted-foreground">Edition</dt>
          <dd>Desktop workspace, version 2.0</dd>
          <dt className="text-muted-foreground">Printing</dt>
          <dd>Windows spooler, raw ZPL to the selected queue</dd>
          <dt className="text-muted-foreground">Data</dt>
          <dd>Adjustments stay review-only; nothing is posted to iTrade</dd>
        </dl>
        <p className="text-xs text-muted-foreground">
          Files are processed by the local FastAPI service and never leave this machine unless you export them.
        </p>
        {updates ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
            <span className="text-xs text-muted-foreground">
              {update && update.message
                ? update.message
                : "Updates come from GitHub Releases."}
              {update && update.state === "downloading" && update.percent > 0 ? ` ${update.percent}%` : ""}
            </span>
            {update?.state === "ready" ? (
              <Button type="button" size="sm" onClick={() => void updates.install()}>
                Restart and install {update.version}
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={updateBusy || update?.state === "checking" || update?.state === "downloading"} onClick={() => void checkUpdate()}>
                Check for updates
              </Button>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Maps the displayed accelerator to the plain key that follows Ctrl. */
export const SHORTCUT_KEYS = new Map<string, ModuleId>(
  Object.values(MODULES).flatMap((module) => {
    const key = moduleShortcutKey(module);
    return key ? [[key, module.id] as [string, ModuleId]] : [];
  }),
);
