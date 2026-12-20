"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock, LogOut, Search, ShieldCheck } from "lucide-react";
import { useTheme } from "next-themes";

import AccountingWorkspace from "@/components/accounting";
import AiWorkspace from "@/components/ai-workspace";
import ApprovalsWorkspace from "@/components/approvals";
import AssetsWorkspace from "@/components/assets";
import ArchiveWorkspace from "@/components/archive";
import A4LabelSheetWorkspace from "@/components/a4-labels";
import BatchPrintWorkspace from "@/components/batch-print";
import MasterDataWorkspace from "@/components/master-data";
import CrmWorkspace from "@/components/crm";
import CustomLayoutWorkspace from "@/components/custom-layouts";
import DataQualityWorkspace from "@/components/data-quality";
import DatabaseWorkspace from "@/components/database-setup";
import ExceptionsWorkspace from "@/components/exceptions";
import FinanceWorkspace from "@/components/finance";
import HeadOfficeWorkspace from "@/components/head-office";
import GovernanceWorkspace from "@/components/governance";
import ImageFixerWorkspace from "@/components/image-fixer";
import ImageWorkspace from "@/components/image-workspace";
import InventoryIntelligenceWorkspace from "@/components/inventory-intelligence";
import ItemFixerWorkspace from "@/components/item-fixer";
import ItemIntelligenceWorkspace from "@/components/item-intelligence";
import IntelReportsWorkspace from "@/components/intel-reports";
import ItemTemplatesWorkspace from "@/components/item-templates";
import LabelDesignerWorkspace from "@/components/label-designer";
import MasterAuditWorkspace from "@/components/master-audit";
import { ModuleRail } from "@/components/module-rail";
import NegativeStockWorkspace from "@/components/negative-stock";
import NetworkWorkspace from "@/components/network-status";
import OverviewWorkspace from "@/components/overview";
import OrderCreatorWorkspace from "@/components/order-creator";
import PdfWorkspace from "@/components/pdf-workspace";
import PeopleWorkspace from "@/components/people";
import ProcurementWorkspace from "@/components/procurement";
import ProductionWorkspace from "@/components/production";
import PromotionHubWorkspace from "@/components/promotion-hub";
import ReconciliationWorkspace from "@/components/reconciliation";
import ReportsWorkspace from "@/components/reports";
import RepricerWorkspace from "@/components/repricer";
import RiskAnalyserWorkspace from "@/components/risk-analyser";
import SettingsWorkspace from "@/components/settings";
import SystemHealthWorkspace from "@/components/system-health";
import UsersWorkspace from "@/components/users";
import WarehouseWorkspace from "@/components/warehouse";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  AboutDialog,
  AppMenuBar,
  CommandPalette,
  Kbd,
  SHORTCUT_KEYS,
  ShortcutSheet,
} from "@/components/desktop-chrome";
import { NoDataNotice } from "@/components/catalogue-shared";
import { PageTransition } from "@/components/motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/erp";
import { MODULES, MODULE_ORDER, NAV } from "@/lib/app-modules";
import type { ModuleId, NavGroup } from "@/lib/app-modules";
import { desktopSelection, isDesktopHost, onDesktopPrintersChanged } from "@/lib/desktop-printers";
import { useCatalogueLoading, useCatalogueStore } from "@/lib/catalogue/store";
import { cn } from "@/lib/utils";

/** Workspaces that manage their own scrolling and fill the content area. */
const FULL_BLEED: ModuleId[] = ["labels", "batch", "sheet", "catalogue"];

/** Screens that show their own no-data state, so the shell does not repeat it. */
const SELF_NO_DATA: ModuleId[] = [
  "overview",
  "catalogue",
  "fixer",
  "images",
  "assistant",
  "repricer",
  "risk",
  "orders",
  "promotions",
  "reports",
  "item-intel",
  "movements",
  "reconciliation",
  "exceptions",
  "quality",
  "intel-reports",
  "health",
  "network",
  "procurement",
  "warehouse",
  "finance",
  "accounting",
  "production",
  "people",
  "assets",
  "crm",
  "head-office",
  "users",
];

type HealthState = "checking" | "online" | "offline";

function HealthBadge({ state }: { state: HealthState }) {
  const tone =
    state === "online"
      ? "border-success/40 bg-success/10 text-success"
      : state === "offline"
        ? "border-destructive/40 bg-destructive/10 text-destructive"
        : "border-warning/40 bg-warning/10 text-warning";
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", tone)}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          state === "online" ? "bg-success" : state === "offline" ? "bg-destructive" : "bg-warning",
        )}
      />
      Service {state}
    </Badge>
  );
}

function NoAccess({ modules, onOpen }: { modules: ModuleId[]; onOpen: (id: ModuleId) => void }) {
  const first = modules[0];
  return (
    <div className="grid h-full min-h-[50vh] place-items-center px-4">
      <div className="max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-sm">
        <span className="mx-auto grid size-11 place-items-center rounded-full bg-muted">
          <Lock className="size-5 text-muted-foreground" />
        </span>
        <h2 className="mt-3 text-base font-semibold tracking-tight">No access to this module</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {modules.length
            ? "Your role does not include this module. Pick another module from the menu, or ask an administrator to change your access."
            : "No modules are switched on for your account yet. Ask an administrator to add access for your role."}
        </p>
        {first ? (
          <Button className="mt-4" size="sm" onClick={() => onOpen(first)}>
            Open {MODULES[first].title}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default function Workspace() {
  const { user, company, modules, signOut } = useAuth();
  const allowed = useMemo(() => new Set<ModuleId>(modules), [modules]);
  const nav = useMemo<NavGroup[]>(
    () =>
      NAV.map((group) => ({ ...group, items: group.items.filter((item) => allowed.has(item.id)) })).filter(
        (group) => group.items.length > 0,
      ),
    [allowed],
  );
  const order = useMemo(() => MODULE_ORDER.filter((id) => allowed.has(id)), [allowed]);
  const [active, setActive] = useState<ModuleId>(() => modules[0] ?? "overview");
  const [health, setHealth] = useState<HealthState>("checking");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [hostLabel, setHostLabel] = useState("Desktop app");
  const [printerStatus, setPrinterStatus] = useState<string | null>(null);
  const [restoredSession, setRestoredSession] = useState<Record<string, unknown> | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const { resolvedTheme, setTheme } = useTheme();

  const current = allowed.has(active);
  const meta = MODULES[active];
  const fullBleed = current && FULL_BLEED.includes(active);
  const catalogue = useCatalogueStore();
  const catalogueLoading = useCatalogueLoading();
  const hasData = catalogue.items.length > 0;

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      let online = false;
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        online = response.ok;
      } catch {
        online = false;
      }
      if (!live) return;
      setHealth(online ? "online" : "offline");
      // Retry quickly while the local service starts, then keep a slow watch.
      timer = setTimeout(check, online ? 60_000 : 3_000);
    }
    check();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Desktop only: mirror the one-time printer choice into the status bar.
  useEffect(() => {
    if (!isDesktopHost()) return;
    let live = true;
    async function sync() {
      try {
        const selection = await desktopSelection();
        if (!live) return;
        setHostLabel("Desktop app");
        const language = selection.printer?.capabilities.language;
        setPrinterStatus(
          selection.reason === "ok" && selection.printer
            ? `${selection.printer.name} · ${!language || language === "unknown" ? "firmware unknown" : language.toUpperCase()}`
            : "No printer selected",
        );
      } catch {
        if (live) setPrinterStatus("Print engine unavailable");
      }
    }
    void sync();
    const stop = onDesktopPrintersChanged(() => void sync());
    return () => {
      live = false;
      stop();
    };
  }, []);

  const open = useCallback(
    (id: ModuleId) => {
      // The home button opens Overview. Without it, open the first module this user may use.
      const target = id === "overview" && !allowed.has("overview") && order.length ? order[0] : id;
      if (!allowed.has(target)) return;
      setActive(target);
      mainRef.current?.scrollTo({ top: 0 });
    },
    [allowed, order],
  );

  const move = useCallback(
    (step: number) => {
      if (!order.length) return;
      const index = order.indexOf(active);
      const next = index < 0 ? order[0] : order[(index + step + order.length) % order.length];
      open(next);
    },
    [active, open, order],
  );

  // Screens can link to each other without props (e.g. "Open Catalogue").
  useEffect(() => {
    function handleOpen(event: Event) {
      const id = (event as CustomEvent<string>).detail;
      if (id && id in MODULES && allowed.has(id as ModuleId)) open(id as ModuleId);
    }
    window.addEventListener("stk:open-module", handleOpen);
    return () => window.removeEventListener("stk:open-module", handleOpen);
  }, [allowed, open]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const modifier = event.ctrlKey || event.metaKey;

      if (modifier && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
        return;
      }
      if (modifier && event.key === "/") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (event.key === "F1") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (typing) return;

      if (modifier && event.key === ",") {
        event.preventDefault();
        open("settings");
        return;
      }
      if (modifier && event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        return;
      }
      if (modifier && !event.shiftKey && !event.altKey) {
        const destination = SHORTCUT_KEYS.get(event.key.toLowerCase());
        if (destination) {
          event.preventDefault();
          open(destination);
        }
        return;
      }
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }
    }

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [move, open, resolvedTheme, setTheme]);

  return (
    <div className="app-shell flex h-screen flex-col overflow-hidden bg-background">
      <AppMenuBar
        active={active}
        groups={nav}
        onSelect={open}
        onCommands={() => setPaletteOpen(true)}
        onShortcuts={() => setShortcutsOpen(true)}
        onAbout={() => setAboutOpen(true)}
        right={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPaletteOpen(true)}
              className="hidden h-7 gap-2 px-2 text-xs font-normal text-muted-foreground sm:inline-flex"
            >
              <Search className="size-3.5" />
              Search
              <span className="ml-1 flex items-center gap-0.5">
                <Kbd>Ctrl</Kbd>
                <Kbd>K</Kbd>
              </span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 sm:hidden"
              aria-label="Search workspaces (Ctrl+K)"
              onClick={() => setPaletteOpen(true)}
            >
              <Search className="size-4" />
            </Button>
            <HealthBadge state={health} />
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 max-w-[180px] gap-1.5 px-1.5 text-xs"
                  aria-label="Account menu"
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
                    {(user.display_name || user.username).slice(0, 2).toUpperCase()}
                  </span>
                  <span className="hidden truncate lg:inline">{user.display_name || user.username}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="space-y-0.5">
                  <div className="truncate text-sm font-medium">{user.display_name || user.username}</div>
                  <div className="truncate text-xs font-normal text-muted-foreground">
                    @{user.username} · {ROLE_LABELS[user.role] ?? user.role}
                  </div>
                  {company ? (
                    <div className="truncate text-xs font-normal text-muted-foreground">{company}</div>
                  ) : null}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground">
                  <ShieldCheck className="size-3.5" />
                  {modules.length} of {MODULE_ORDER.length} modules open
                </div>
                {allowed.has("users") ? (
                  <DropdownMenuItem onSelect={() => open("users")}>
                    <ShieldCheck className="size-4" /> Users &amp; access
                  </DropdownMenuItem>
                ) : null}
                {allowed.has("settings") ? (
                  <DropdownMenuItem onSelect={() => open("settings")}>Settings</DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void signOut()}>
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        <ModuleRail groups={nav} active={active} onSelect={open} />

        <main
          ref={mainRef}
          className={cn("min-h-0 min-w-0 flex-1", fullBleed ? "overflow-hidden" : "overflow-y-auto")}
        >
        <div className={cn(fullBleed ? "h-full" : "w-full px-2 py-3 lg:px-3 lg:py-4")}>
          {!current ? (
            <NoAccess modules={order} onOpen={open} />
          ) : (
            <>
          {!hasData && !catalogueLoading && !SELF_NO_DATA.includes(active) ? (
            <div className="mb-3">
              <NoDataNotice compact />
            </div>
          ) : null}
          <PageTransition viewKey={active} className={fullBleed ? "h-full" : undefined}>
            {active === "overview" ? (
              <OverviewWorkspace health={health} />
            ) : (
              <>
                {active === "catalogue" ? <MasterDataWorkspace /> : null}
                {active === "pdf" ? <PdfWorkspace /> : null}
                {active === "image" ? <ImageWorkspace /> : null}
                {active === "fixer" ? <ItemFixerWorkspace /> : null}
                {active === "images" ? <ImageFixerWorkspace /> : null}
                {active === "assistant" ? <AiWorkspace /> : null}
                {active === "repricer" ? <RepricerWorkspace /> : null}
                {active === "risk" ? <RiskAnalyserWorkspace /> : null}
                {active === "orders" ? <OrderCreatorWorkspace /> : null}
                {active === "promotions" ? <PromotionHubWorkspace /> : null}
                {active === "reports" ? <ReportsWorkspace /> : null}
                {active === "approvals" ? <ApprovalsWorkspace /> : null}
                {active === "governance" ? <GovernanceWorkspace /> : null}
                {active === "negative" ? <NegativeStockWorkspace initialSession={restoredSession} /> : null}
                {active === "audit" ? <MasterAuditWorkspace /> : null}
                {active === "templates" ? <ItemTemplatesWorkspace /> : null}
                {active === "layouts" ? <CustomLayoutWorkspace /> : null}
                {active === "archive" ? (
                  <ArchiveWorkspace
                    onRestore={(session) => {
                      setRestoredSession(session);
                      open("negative");
                    }}
                  />
                ) : null}
                {active === "labels" ? <LabelDesignerWorkspace /> : null}
                {active === "batch" ? <BatchPrintWorkspace /> : null}
                {active === "sheet" ? <A4LabelSheetWorkspace /> : null}
                {active === "item-intel" ? <ItemIntelligenceWorkspace /> : null}
                {active === "movements" ? <InventoryIntelligenceWorkspace /> : null}
                {active === "reconciliation" ? <ReconciliationWorkspace /> : null}
                {active === "exceptions" ? <ExceptionsWorkspace /> : null}
                {active === "quality" ? <DataQualityWorkspace /> : null}
                {active === "intel-reports" ? <IntelReportsWorkspace /> : null}
                {active === "health" ? <SystemHealthWorkspace /> : null}
                {active === "network" ? <NetworkWorkspace /> : null}
                {active === "procurement" ? <ProcurementWorkspace /> : null}
                {active === "warehouse" ? <WarehouseWorkspace /> : null}
                {active === "finance" ? <FinanceWorkspace /> : null}
                {active === "accounting" ? <AccountingWorkspace /> : null}
                {active === "production" ? <ProductionWorkspace /> : null}
                {active === "people" ? <PeopleWorkspace /> : null}
                {active === "assets" ? <AssetsWorkspace /> : null}
                {active === "crm" ? <CrmWorkspace /> : null}
                {active === "head-office" ? <HeadOfficeWorkspace /> : null}
                {active === "users" ? <UsersWorkspace /> : null}
                {active === "database" ? <DatabaseWorkspace /> : null}
                {active === "settings" ? <SettingsWorkspace /> : null}
              </>
            )}
          </PageTransition>
            </>
          )}
          </div>
        </main>
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-border bg-muted/40 px-3 text-[11px] text-muted-foreground">
        <span className="flex shrink-0 items-center gap-1.5">
          <span
            className={cn(
              "size-1.5 rounded-full",
              health === "online" ? "bg-success" : health === "offline" ? "bg-destructive" : "bg-warning",
            )}
          />
          {health === "online" ? "Service ready" : health === "offline" ? "Service offline" : "Checking service"}
        </span>
        <span className="text-muted-foreground/40">|</span>
        <span className={cn("flex shrink-0 items-center gap-1.5", !hasData && !catalogueLoading && "text-destructive")}>
          <span
            className={cn(
              "size-1.5 rounded-full",
              hasData ? "bg-success" : catalogueLoading ? "animate-pulse bg-warning" : "bg-destructive",
            )}
          />
          {hasData ? `${catalogue.items.length.toLocaleString()} items` : catalogueLoading ? "Loading items…" : "No data"}
        </span>
        <span className="text-muted-foreground/40">|</span>
        <span className="min-w-0 truncate">
          {hostLabel}
          {printerStatus ? ` · ${printerStatus}` : ""}
        </span>
        <span className="ml-auto hidden shrink-0 truncate pl-3 md:inline">
          {company ? `${company} · ` : ""}
          {current ? meta.title : "No access"}
        </span>
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          <Kbd className="h-[14px] px-1">Ctrl</Kbd>
          <Kbd className="h-[14px] px-1">K</Kbd>
          commands
        </span>
      </footer>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} groups={nav} onSelect={open} />
      <ShortcutSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
