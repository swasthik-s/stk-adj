"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useTheme } from "next-themes";

import AccountingWorkspace from "@/components/accounting";
import AiWorkspace from "@/components/ai-workspace";
import ApprovalsWorkspace from "@/components/approvals";
import AssetsWorkspace from "@/components/assets";
import ArchiveWorkspace from "@/components/archive";
import A4LabelSheetWorkspace from "@/components/a4-labels";
import BatchPrintWorkspace from "@/components/batch-print";
import CatalogueWorkspace from "@/components/catalogue";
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
import { MODULES, MODULE_ORDER, NAV } from "@/lib/app-modules";
import type { ModuleId } from "@/lib/app-modules";
import { desktopSelection, isDesktopHost, onDesktopPrintersChanged } from "@/lib/desktop-printers";
import { useCatalogueStore } from "@/lib/catalogue/store";
import { cn } from "@/lib/utils";

/** Workspaces that manage their own scrolling and fill the content area. */
const FULL_BLEED: ModuleId[] = ["labels", "batch", "sheet"];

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

export default function Workspace() {
  const [active, setActive] = useState<ModuleId>("overview");
  const [health, setHealth] = useState<HealthState>("checking");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [hostLabel, setHostLabel] = useState("Desktop app");
  const [printerStatus, setPrinterStatus] = useState<string | null>(null);
  const [restoredSession, setRestoredSession] = useState<Record<string, unknown> | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const { resolvedTheme, setTheme } = useTheme();

  const meta = MODULES[active];
  const fullBleed = FULL_BLEED.includes(active);
  const catalogue = useCatalogueStore();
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

  const open = useCallback((id: ModuleId) => {
    setActive(id);
    mainRef.current?.scrollTo({ top: 0 });
  }, []);

  const move = useCallback(
    (step: number) => {
      const index = MODULE_ORDER.indexOf(active);
      open(MODULE_ORDER[(index + step + MODULE_ORDER.length) % MODULE_ORDER.length]);
    },
    [active, open],
  );

  // Screens can link to each other without props (e.g. "Open Catalogue").
  useEffect(() => {
    function handleOpen(event: Event) {
      const id = (event as CustomEvent<string>).detail;
      if (id && id in MODULES) open(id as ModuleId);
    }
    window.addEventListener("stk:open-module", handleOpen);
    return () => window.removeEventListener("stk:open-module", handleOpen);
  }, [open]);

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
        groups={NAV}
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
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        <ModuleRail groups={NAV} active={active} onSelect={open} />

        <main
          ref={mainRef}
          className={cn("min-h-0 min-w-0 flex-1", fullBleed ? "overflow-hidden" : "overflow-y-auto")}
        >
        <div className={cn(fullBleed ? "h-full" : "w-full px-2 py-3 lg:px-3 lg:py-4")}>
          {!hasData && !SELF_NO_DATA.includes(active) ? (
            <div className="mb-3">
              <NoDataNotice compact />
            </div>
          ) : null}
          <PageTransition viewKey={active} className={fullBleed ? "h-full" : undefined}>
            {active === "overview" ? (
              <OverviewWorkspace health={health} />
            ) : (
              <>
                {active === "catalogue" ? <CatalogueWorkspace /> : null}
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
        <span className={cn("flex shrink-0 items-center gap-1.5", !hasData && "text-destructive")}>
          <span className={cn("size-1.5 rounded-full", hasData ? "bg-success" : "bg-destructive")} />
          {hasData ? `${catalogue.items.length.toLocaleString()} items` : "No data"}
        </span>
        <span className="text-muted-foreground/40">|</span>
        <span className="min-w-0 truncate">
          {hostLabel}
          {printerStatus ? ` · ${printerStatus}` : ""}
        </span>
        <span className="ml-auto hidden shrink-0 truncate pl-3 md:inline">{meta.title}</span>
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          <Kbd className="h-[14px] px-1">Ctrl</Kbd>
          <Kbd className="h-[14px] px-1">K</Kbd>
          commands
        </span>
      </footer>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} groups={NAV} onSelect={open} />
      <ShortcutSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
