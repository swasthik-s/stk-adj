"use client";

import { useEffect, useState } from "react";
import { ChevronsLeft, ChevronsRight } from "lucide-react";

import type { ModuleId, NavGroup } from "@/lib/app-modules";
import { cn } from "@/lib/utils";

const RAIL_KEY = "stk-adj.rail.collapsed";

/**
 * Two-step navigation, as in desktop ERP software:
 * the left rail holds the module groups, and the step-2 panel shows the tools
 * of the open group right next to it. The main screen keeps the work area.
 */
export function ModuleRail({
  groups,
  active,
  onSelect,
}: {
  groups: NavGroup[];
  active: ModuleId;
  onSelect: (id: ModuleId) => void;
}) {
  const activeGroup = groups.find((group) => group.items.some((item) => item.id === active))?.group;
  const [openGroup, setOpenGroup] = useState<string | null>(activeGroup ?? groups[0]?.group ?? null);
  // The rail can fold away so a wide grid, like the item master, uses the full window.
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(RAIL_KEY) === "1");
    } catch {
      /* storage can be blocked; keep the rail open */
    }
  }, []);

  function toggleRail() {
    setCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(RAIL_KEY, next ? "1" : "0");
      } catch {
        /* ignore a blocked storage */
      }
      return next;
    });
  }

  // Follow the screen the user opens from the menu bar, palette or a shortcut.
  useEffect(() => {
    if (activeGroup) setOpenGroup(activeGroup);
  }, [activeGroup]);

  const panel = groups.find((group) => group.group === openGroup);
  const PanelIcon = panel?.icon;

  return (
    <div className="hidden min-h-0 shrink-0 sm:flex">
      <nav
        aria-label="Module groups"
        className={cn(
          "flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-sidebar p-1.5 transition-[width] duration-200",
          collapsed ? "w-[52px]" : "w-[88px]",
        )}
      >
        {groups.map((group) => {
          const Icon = group.icon;
          const open = openGroup === group.group;
          const holdsActive = group.items.some((item) => item.id === active);
          return (
            <button
              key={group.group}
              type="button"
              aria-expanded={open}
              title={group.blurb}
              onClick={() => setOpenGroup(open ? null : group.group)}
              className={cn(
                "relative flex w-full flex-col items-center gap-1 rounded-lg border border-transparent px-1 py-2 text-[10px] font-medium leading-tight transition-colors",
                "focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none",
                open
                  ? "border-border bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                holdsActive && !open && "text-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-7 place-items-center rounded-md transition-colors",
                  holdsActive
                    ? "bg-primary text-primary-foreground"
                    : "bg-background/70 text-muted-foreground ring-1 ring-border",
                )}
              >
                <Icon className="size-4" />
              </span>
              {collapsed ? null : <span className="w-full truncate text-center">{group.group}</span>}
              {holdsActive ? (
                <span className="absolute top-1/2 left-0 h-6 w-0.5 -translate-y-1/2 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
        <button
          type="button"
          title={collapsed ? "Show the navigation panel" : "Hide the navigation panel"}
          aria-label={collapsed ? "Show the navigation panel" : "Hide the navigation panel"}
          aria-pressed={collapsed}
          onClick={toggleRail}
          className="mt-auto flex w-full items-center justify-center rounded-md border border-transparent py-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
        >
          {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          {collapsed ? null : <span className="pl-1 text-[10px] font-medium">Hide</span>}
        </button>
      </nav>

      {panel && PanelIcon && !collapsed ? (
        <aside
          aria-label={`${panel.group} tools`}
          className="flex w-[224px] shrink-0 flex-col overflow-hidden border-r border-border bg-muted/30"
        >
          <div className="flex items-start gap-2 border-b border-border px-2.5 py-2">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-xs font-semibold tracking-tight">
                <PanelIcon className="size-3.5 text-muted-foreground" />
                {panel.group}
              </p>
              <p className="pt-0.5 text-[10px] leading-snug text-muted-foreground">{panel.blurb}</p>
            </div>
            <button
              type="button"
              aria-label="Hide the tool panel"
              onClick={() => setOpenGroup(null)}
              className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ChevronsLeft className="size-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 content-start gap-1.5 overflow-y-auto p-2">
            {panel.items.map((item) => {
              const Icon = item.icon;
              const current = item.id === active;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.description}
                  aria-current={current ? "page" : undefined}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    "flex min-h-[62px] flex-col items-start gap-1 rounded-md border px-2 py-1.5 text-left transition-colors",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    current
                      ? "border-primary/50 bg-primary/5 shadow-sm"
                      : "border-border/70 bg-background/60 hover:border-foreground/20 hover:bg-background",
                  )}
                >
                  <Icon className={cn("size-4", current ? "text-primary" : "text-muted-foreground")} />
                  <span className="text-[11px] leading-tight font-medium">{item.label}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-auto border-t border-border px-2.5 py-1.5 text-[10px] text-muted-foreground">
            Ctrl+K finds every tool
          </p>
        </aside>
      ) : null}
    </div>
  );
}
