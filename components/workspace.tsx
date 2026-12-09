"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Database,
  FileText,
  Search,
} from "lucide-react";
import { useTheme } from "next-themes";

import AiWorkspace from "@/components/ai-workspace";
import ApprovalsWorkspace from "@/components/approvals";
import ArchiveWorkspace from "@/components/archive";
import A4LabelSheetWorkspace from "@/components/a4-labels";
import BatchPrintWorkspace from "@/components/batch-print";
import CatalogueWorkspace from "@/components/catalogue";
import CustomLayoutWorkspace from "@/components/custom-layouts";
import GovernanceWorkspace from "@/components/governance";
import ImageFixerWorkspace from "@/components/image-fixer";
import ImageWorkspace from "@/components/image-workspace";
import ItemFixerWorkspace from "@/components/item-fixer";
import ItemTemplatesWorkspace from "@/components/item-templates";
import LabelDesignerWorkspace from "@/components/label-designer";
import LabelStudioWorkspace from "@/components/label-studio";
import MasterAuditWorkspace from "@/components/master-audit";
import NegativeStockWorkspace from "@/components/negative-stock";
import OrderCreatorWorkspace from "@/components/order-creator";
import PdfWorkspace from "@/components/pdf-workspace";
import PromotionHubWorkspace from "@/components/promotion-hub";
import ReportsWorkspace from "@/components/reports";
import RepricerWorkspace from "@/components/repricer";
import RiskAnalyserWorkspace from "@/components/risk-analyser";
import SettingsWorkspace from "@/components/settings";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  AboutDialog,
  AppMenuBar,
  CommandPalette,
  Kbd,
  SHORTCUT_KEYS,
  ShortcutSheet,
} from "@/components/desktop-chrome";
import { PageTransition, Stagger, StaggerItem } from "@/components/motion";
import { Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MODULES, MODULE_ORDER, NAV } from "@/lib/app-modules";
import type { ModuleId, ModuleMeta } from "@/lib/app-modules";
import { useCatalogueStore } from "@/lib/catalogue/store";
import { desktopSelection, isDesktopHost, onDesktopPrintersChanged } from "@/lib/desktop-printers";
import { cn } from "@/lib/utils";

const WORKSPACE_CARDS: ModuleMeta[] = [
  MODULES.catalogue,
  MODULES.pdf,
  MODULES.image,
  MODULES.negative,
  MODULES.audit,
  MODULES.fixer,
  MODULES.images,
  MODULES.repricer,
  MODULES.risk,
  MODULES.orders,
  MODULES.promotions,
  MODULES.reports,
  MODULES.templates,
  MODULES.layouts,
  MODULES.labels,
  MODULES.batch,
  MODULES.sheet,
  MODULES.studio,
  MODULES.approvals,
  MODULES.governance,
  MODULES.archive,
  MODULES.settings,
];

/** Workspaces that manage their own scrolling and fill the content area. */
const FULL_BLEED: ModuleId[] = ["labels", "batch", "sheet", "studio"];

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
      API {state}
    </Badge>
  );
}

export default function Workspace() {
  const [active, setActive] = useState<ModuleId>("overview");
  const [health, setHealth] = useState<HealthState>("checking");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [hostLabel, setHostLabel] = useState("Web build");
  const [printerStatus, setPrinterStatus] = useState<string | null>(null);
  const [restoredSession, setRestoredSession] = useState<Record<string, unknown> | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const { resolvedTheme, setTheme } = useTheme();
  const catalogue = useCatalogueStore();

  const meta = MODULES[active];
  const fullBleed = FULL_BLEED.includes(active);

  useEffect(() => {
    let live = true;
    async function check() {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!live) return;
        setHealth(response.ok ? "online" : "offline");
      } catch {
        if (live) setHealth("offline");
      }
    }
    check();
    const timer = setInterval(check, 60_000);
    return () => {
      live = false;
      clearInterval(timer);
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
    <div className="flex h-screen flex-col overflow-hidden bg-background">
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

      <div className="flex min-h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-background px-3 lg:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-md border border-border bg-muted/50 text-muted-foreground">
            <meta.icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight">{meta.title}</h1>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">{meta.description}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Previous workspace (Alt+Left)"
            onClick={() => move(-1)}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Next workspace (Alt+Right)"
            onClick={() => move(1)}
          >
            <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>

      <main
        ref={mainRef}
        className={cn("min-h-0 flex-1", fullBleed ? "overflow-hidden" : "overflow-y-auto")}
      >
        <div className={cn(fullBleed ? "h-full" : "mx-auto w-full max-w-[1680px] px-4 py-6 lg:px-6 lg:py-8")}>
          <PageTransition viewKey={active} className={fullBleed ? "h-full" : undefined}>
            {active === "overview" ? (
              <>
                <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <StaggerItem>
                    <StatCard label="Catalogue items" value={catalogue.items.length.toLocaleString()} note={catalogue.sourceName || "Import the masterlist to start"} icon={Boxes} />
                  </StaggerItem>
                  <StaggerItem>
                    <StatCard label="Document tools" value="2" note="PDF and image extraction" icon={FileText} />
                  </StaggerItem>
                  <StaggerItem>
                    <StatCard label="Intelligence tools" value="6" note="Reprice, risk, orders, promos, fixer, reports" icon={Database} />
                  </StaggerItem>
                  <StaggerItem>
                    <StatCard
                      label="Backend"
                      value={health === "online" ? "Online" : health === "offline" ? "Offline" : "Checking"}
                      note="FastAPI service at /api"
                      icon={Activity}
                    />
                  </StaggerItem>
                </Stagger>

                <Stagger className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" stagger={0.05} delay={0.05}>
                  {WORKSPACE_CARDS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <StaggerItem key={item.id} className="h-full" hover>
                        <Card className="group h-full flex-col justify-between gap-4 py-5 shadow-none transition-colors hover:border-foreground/25">
                          <CardHeader className="gap-2 px-5">
                            <span className="grid size-8 place-items-center rounded-md border border-border bg-muted/50 text-muted-foreground">
                              <Icon className="size-4" />
                            </span>
                            <CardTitle className="text-sm">{item.label}</CardTitle>
                            <CardDescription className="text-xs leading-relaxed">{item.description}</CardDescription>
                          </CardHeader>
                          <CardContent className="px-3">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="justify-start font-normal text-foreground"
                              onClick={() => open(item.id)}
                            >
                              Open workspace
                              <ArrowUpRight className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                            </Button>
                          </CardContent>
                        </Card>
                      </StaggerItem>
                    );
                  })}
                </Stagger>

                <div className="grid gap-4 lg:grid-cols-2">
                  <SectionCard
                    title="Standard workflow"
                    description="The same review-first sequence used by the original desktop process."
                  >
                    <ol className="space-y-3 text-sm text-muted-foreground">
                      {[
                        "Export the masterlist CSV and the negative-stock report from iTrade.",
                        "Upload both files; the matcher proposes conservative outer/single break pairs.",
                        "Download the verification workbook and have staff confirm shelf quantities.",
                        "Import the completed verification, then generate the adjustment ZIP and iTrade TXT files.",
                      ].map((step, index) => (
                        <li key={step} className="flex gap-3">
                          <span className="grid size-5 shrink-0 place-items-center rounded-full border border-border bg-secondary text-[11px] font-semibold text-foreground">
                            {index + 1}
                          </span>
                          <span className="leading-relaxed">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </SectionCard>

                  <SectionCard
                    title="Deployment notes"
                    description="This build runs on Vercel as two services in a single project."
                  >
                    <Notice tone="warning" title="Public, unauthenticated workspace">
                      Anyone who can reach this URL can call the API and process files. Use Vercel Deployment
                      Protection or add authentication before connecting confidential supplier data.
                    </Notice>
                    <Notice tone="info" title="Files stay on this machine">
                      File work sends the file straight to the API and keeps no cloud copy. The desktop build points
                      at the local FastAPI service, so file work needs no internet connection. A hosted API still
                      applies its own request size limit.
                    </Notice>
                  </SectionCard>
                </div>
              </>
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
                {active === "studio" ? <LabelStudioWorkspace /> : null}
                {active === "settings" ? <SettingsWorkspace /> : null}
              </>
            )}
          </PageTransition>
        </div>
      </main>

      <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-border bg-muted/40 px-3 text-[11px] text-muted-foreground">
        <span className="flex shrink-0 items-center gap-1.5">
          <span
            className={cn(
              "size-1.5 rounded-full",
              health === "online" ? "bg-success" : health === "offline" ? "bg-destructive" : "bg-warning",
            )}
          />
          {health === "online" ? "API connected" : health === "offline" ? "API offline" : "Checking API"}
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
