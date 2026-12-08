"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  ClipboardCheck,
  Database,
  FileImage,
  FileSpreadsheet,
  FileText,
  Layers3,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  Tag,
  Terminal,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import ArchiveWorkspace from "@/components/archive";
import CustomLayoutWorkspace from "@/components/custom-layouts";
import ImageWorkspace from "@/components/image-workspace";
import ItemTemplatesWorkspace from "@/components/item-templates";
import LabelDesignerWorkspace from "@/components/label-designer";
import MasterAuditWorkspace from "@/components/master-audit";
import NegativeStockWorkspace from "@/components/negative-stock";
import PdfWorkspace from "@/components/pdf-workspace";
import SettingsWorkspace from "@/components/settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { ActiveNavPill, PageTransition, Stagger, StaggerItem } from "@/components/motion";
import { InfoHint, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

type ModuleId =
  | "overview"
  | "pdf"
  | "image"
  | "negative"
  | "audit"
  | "templates"
  | "layouts"
  | "labels"
  | "archive"
  | "settings";

type ModuleMeta = {
  id: ModuleId;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
};

type NavGroup = { group: string; items: ModuleMeta[] };

const MODULES: Record<ModuleId, ModuleMeta> = {
  overview: {
    id: "overview",
    label: "Overview",
    title: "Operations overview",
    description:
      "A unified workspace for document conversion, masterlist auditing and stock-adjustment preparation.",
    icon: LayoutDashboard,
  },
  pdf: {
    id: "pdf",
    label: "PDF to Excel",
    title: "PDF to Excel",
    description:
      "Extract invoice tables, barcodes and text from supplier PDFs, then download a formatted workbook and iTrade import files.",
    icon: FileText,
  },
  image: {
    id: "image",
    label: "Image to Excel",
    title: "Image to Excel",
    description:
      "Run local OCR on photographed or scanned documents, edit the reconstructed grid, and export Excel, CSV and text.",
    icon: FileImage,
  },
  negative: {
    id: "negative",
    label: "Negative stock",
    title: "Negative stock",
    description:
      "Review negative-stock lines, confirm conservative bundle-break candidates and build reviewed adjustment workbooks.",
    icon: Boxes,
  },
  audit: {
    id: "audit",
    label: "Master audit",
    title: "Master sheet audit",
    description:
      "Audit the iTrade masterlist for negative stock, below-cost pricing, missing master data and duplicate barcodes.",
    icon: ClipboardCheck,
  },
  templates: {
    id: "templates",
    label: "Item templates",
    title: "Item templates",
    description:
      "Prepare item creation, activation and description-change requests in the existing approval formats.",
    icon: FileSpreadsheet,
  },
  layouts: {
    id: "layouts",
    label: "Custom layouts",
    title: "Custom layouts",
    description:
      "Scan uploaded Excel templates, save their field mapping, and fill them without losing workbook styling.",
    icon: Layers3,
  },
  labels: {
    id: "labels",
    label: "Label designer",
    title: "Label designer",
    description:
      "Build ZPL II label formats on a drag-and-drop canvas with barcodes and QR codes, then download .prn files for Zebra printers.",
    icon: Tag,
  },
  archive: {
    id: "archive",
    label: "Archive & history",
    title: "Archive & history",
    description:
      "Browse saved analysis sessions, matching runs, snapshots, generated batches and reusable templates.",
    icon: Database,
  },
  settings: {
    id: "settings",
    label: "Settings",
    title: "Settings",
    description:
      "Manage store defaults, signatories, matching thresholds, retention windows and storage usage.",
    icon: Settings2,
  },
};

const NAV: NavGroup[] = [
  { group: "Workspace", items: [MODULES.overview, MODULES.pdf, MODULES.image] },
  { group: "Inventory", items: [MODULES.negative, MODULES.audit, MODULES.templates, MODULES.layouts] },
  { group: "Printing", items: [MODULES.labels] },
  { group: "System", items: [MODULES.archive, MODULES.settings] },
];

const WORKSPACE_CARDS: ModuleMeta[] = [
  MODULES.pdf,
  MODULES.image,
  MODULES.negative,
  MODULES.audit,
  MODULES.templates,
  MODULES.layouts,
  MODULES.labels,
  MODULES.archive,
  MODULES.settings,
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
      API {state}
    </Badge>
  );
}

function SidebarNav({ active, onSelect }: { active: ModuleId; onSelect: (id: ModuleId) => void }) {
  return (
    <nav className="flex flex-col gap-6">
      {NAV.map((group) => (
        <div key={group.group} className="space-y-1.5">
          <p className="px-3 pb-1 text-xs font-medium text-muted-foreground">{group.group}</p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === active;
            return (
              <div key={item.id} className="relative">
                {isActive ? <ActiveNavPill layoutId="sidebar-active" /> : null}
                <Button
                  variant="ghost"
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    "relative h-8 w-full justify-start gap-2.5 px-3 font-normal",
                    isActive
                      ? "font-medium text-sidebar-accent-foreground hover:bg-transparent"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {item.label}
                </Button>
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export default function Workspace() {
  const [active, setActive] = useState<ModuleId>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [health, setHealth] = useState<HealthState>("checking");
  const [restoredSession, setRestoredSession] = useState<Record<string, unknown> | null>(null);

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

  const meta = MODULES[active];

  function open(id: ModuleId) {
    setActive(id);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div
      className={cn(
        "min-h-screen lg:grid",
        sidebarOpen ? "lg:grid-cols-[264px_minmax(0,1fr)]" : "lg:grid-cols-[minmax(0,1fr)]",
      )}
    >
      <aside
        className={cn(
          "sticky top-0 hidden h-screen flex-col overflow-hidden border-r border-sidebar-border bg-sidebar px-3 py-6 lg:flex",
          !sidebarOpen && "lg:hidden",
        )}
      >
        <div className="flex items-center gap-3 px-3 pb-6">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground text-xs font-semibold text-background">
            SA
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight">STK-ADJ</p>
            <p className="truncate text-xs text-muted-foreground">Inventory operations</p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <SidebarNav active={active} onSelect={open} />
        </div>
        <div className="mt-6 space-y-3 px-3 pt-4">
          <Separator />
          <div className="space-y-1 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-3.5" />
              Public workspace
            </div>
            <p>Adjustments stay review-only; nothing is posted to iTrade.</p>
            <p className="text-[11px] text-muted-foreground/70">STK-ADJ Web · Vercel Services</p>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 py-1.5 backdrop-blur lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="hidden lg:inline-flex"
              aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
              aria-pressed={sidebarOpen}
              onClick={() => setSidebarOpen((value) => !value)}
            >
              {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="lg:hidden" aria-label="Open navigation">
                  <Menu />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                {NAV.map((group, index) => (
                  <div key={group.group}>
                    {index > 0 ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuLabel className="text-[10px] tracking-[0.16em] uppercase">
                      {group.group}
                    </DropdownMenuLabel>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <DropdownMenuItem key={item.id} onSelect={() => open(item.id)}>
                          <Icon className="size-4" />
                          {item.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </div>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap">
                <BreadcrumbItem className="hidden sm:inline-flex">
                  <BreadcrumbLink asChild>
                    <button type="button" onClick={() => open("overview")}>
                      Workspace
                    </button>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden sm:block" />
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate">{meta.title}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            <InfoHint label={`About ${meta.title}`}>{meta.description}</InfoHint>
            <h1 className="sr-only">{meta.description}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <HealthBadge state={health} />
            <Badge variant="outline" className="hidden gap-1.5 text-muted-foreground sm:inline-flex">
              <Terminal className="size-3" />
              Vercel Services
            </Badge>
            <Separator orientation="vertical" className="hidden h-6 sm:block" />
            <ThemeToggle />
          </div>
        </header>

        <main
          className={cn(
            "w-full flex-1",
            active === "labels"
              ? "overflow-hidden"
              : "mx-auto max-w-[1680px] px-4 py-6 lg:px-8 lg:py-8 2xl:px-10",
          )}
        >
          <PageTransition viewKey={active}>
          {active === "overview" ? (
            <>
              <Stagger className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StaggerItem>
                  <StatCard label="Document tools" value="2" note="PDF and image extraction" icon={FileText} />
                </StaggerItem>
                <StaggerItem>
                  <StatCard label="Inventory tools" value="4" note="Stock, audit, templates, layouts" icon={Boxes} />
                </StaggerItem>
                <StaggerItem>
                  <StatCard label="Archive" value="MongoDB" note="Sessions, runs and batches" icon={Database} />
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
                  <Notice tone="info" title="Serverless limits">
                    The FastAPI service runs as a Vercel Function with a 300 second ceiling. Larger files upload
                    directly to private Vercel Blob storage so they bypass the function body limit.
                  </Notice>
                </SectionCard>
              </div>
            </>
          ) : (
            <>
              {active === "pdf" ? <PdfWorkspace /> : null}
              {active === "image" ? <ImageWorkspace /> : null}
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
              {active === "settings" ? <SettingsWorkspace /> : null}
            </>
          )}
          </PageTransition>
        </main>
      </div>
    </div>
  );
}
