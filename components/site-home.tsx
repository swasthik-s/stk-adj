import { ArrowRight, ArrowUpRight, Check } from "lucide-react";

import { NAV } from "@/lib/app-modules";

const INK = "#12110f";
const PAPER = "#f5f1e8";
const GOLD = "#c9a24a";
const GREEN = "#0b6b3a";
const LINE = "rgba(18,17,15,0.12)";

const PROOF = [
  { value: "30+", label: "modules in one workspace" },
  { value: "200+", label: "label sizes, plus custom" },
  { value: "ZPL II", label: "203 and 300 dpi output" },
];

const FEATURES = [
  {
    n: "01",
    title: "One desk for stock",
    body: "Documents, catalogue, negative stock, audit, repricing and orders live in one place. No more hopping between spreadsheets.",
  },
  {
    n: "02",
    title: "Every change is checked",
    body: "Each module ends with a clear check list. Fix the few problems that matter, and print or export with confidence.",
  },
  {
    n: "03",
    title: "Built for the floor",
    body: "Barcode labels, shelf sheets and batch CSV runs print on real Zebra printers. The same label works on screen and in the ZPL.",
  },
  {
    n: "04",
    title: "Quiet by design",
    body: "The workspace stays neutral so the data is in front. Status is shown in plain words: ready, warning, or needs a fix.",
  },
];

const STEPS = [
  { n: "01", title: "Bring it in", body: "Drop PDFs, photos, spreadsheets or a supplier list. The app reads the grid and maps the columns." },
  { n: "02", title: "Check the data", body: "The audit, fixer and quality modules show what is wrong and let you correct it in place." },
  { n: "03", title: "Make the change", body: "Negative stock, repricing, promotions and transfers are prepared as reviewable adjustments." },
  { n: "04", title: "Print and hand over", body: "Design the label, check it live, download the .prn, or merge a CSV into a batch of labels." },
];

const PRINT_POINTS = [
  "Every layer is editable: text, barcode, QR, box, line and image.",
  "Drag, resize and snap on a true dot grid, with guides to the label edge.",
  "Live checks catch bad data, short barcodes and clipped layers before you print.",
  "Batch tokens like {{sku}} and {{price}} merge from a CSV. ZPL is shown as you go.",
];

function Mark({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="grid size-8 place-items-center rounded-lg text-[11px] font-bold tracking-tight"
        style={{ background: GOLD, color: INK }}
      >
        SA
      </span>
      <span className="leading-none">
        <span className="block text-[15px] font-semibold tracking-tight" style={{ color: light ? PAPER : INK }}>
          STK-ADJ
        </span>
        <span className="mt-0.5 block text-[10px] font-medium tracking-[0.16em] uppercase" style={{ color: light ? "rgba(245,241,232,0.55)" : "rgba(18,17,15,0.55)" }}>
          Stock adjustment
        </span>
      </span>
    </span>
  );
}

function Barcode({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`h-10 w-full ${className}`}
      style={{
        backgroundImage: `repeating-linear-gradient(90deg, ${INK} 0 2px, transparent 2px 4px, ${INK} 4px 5px, transparent 5px 8px, ${INK} 8px 11px, transparent 11px 13px, ${INK} 13px 14px, transparent 14px 17px)`,
      }}
    />
  );
}

const QR_ROWS = ["1110111", "1001010", "1011101", "1110011", "0101110", "1001011", "1110101"];

function Qr({ size = 5 }: { size?: number }) {
  return (
    <div aria-hidden className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(7, ${size}px)` }}>
      {QR_ROWS.flatMap((row, y) =>
        row.split("").map((cell, x) => (
          <span key={`${x}-${y}`} style={{ width: size, height: size, background: cell === "1" ? INK : "transparent" }} />
        )),
      )}
    </div>
  );
}

function Specimen({ className = "" }: { className?: string }) {
  return (
    <div className={`rotate-[-2deg] rounded-[6px] bg-white p-4 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.55)] ${className}`} style={{ color: INK }}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[9px] font-semibold tracking-[0.18em] uppercase" style={{ color: GREEN }}>
            Northgate Retail
          </p>
          <p className="mt-1 text-lg leading-none font-semibold tracking-tight">Black Canvas Tote</p>
          <p className="mt-1 font-mono text-[10px]">SKU 8842-BLK · 38 × 42 cm</p>
        </div>
        <Qr />
      </div>
      <div className="mt-4 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <Barcode className="h-9" />
          <p className="mt-1 text-center font-mono text-[9px] tracking-[0.22em]">0 884210 004521</p>
        </div>
        <div className="text-right">
          <p className="text-[9px] font-semibold tracking-[0.16em] uppercase" style={{ color: "rgba(18,17,15,0.5)" }}>
            Price
          </p>
          <p className="text-2xl leading-none font-semibold tracking-tight">₱1,299</p>
        </div>
      </div>
    </div>
  );
}

function HeroMock() {
  return (
    <div className="relative">
      <div className="site-ink-lines overflow-hidden rounded-[1.6rem] p-2 shadow-[0_40px_80px_-40px_rgba(18,17,15,0.6)]" style={{ background: INK }}>
        <div className="overflow-hidden rounded-[1.15rem]" style={{ background: PAPER }}>
          {/* window bar */}
          <div className="flex items-center gap-2 border-b px-4 py-2.5" style={{ borderColor: LINE }}>
            <span className="flex gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: "rgba(18,17,15,0.16)" }} />
              <span className="size-2.5 rounded-full" style={{ background: "rgba(18,17,15,0.16)" }} />
              <span className="size-2.5 rounded-full" style={{ background: "rgba(18,17,15,0.16)" }} />
            </span>
            <span className="ml-2 truncate font-mono text-[10px]" style={{ color: "rgba(18,17,15,0.55)" }}>
              STK-ADJ — Printing / Labels / Designer
            </span>
          </div>
          <div className="flex">
            {/* mini rail */}
            <div className="hidden w-28 shrink-0 space-y-1 border-r p-3 sm:block" style={{ borderColor: LINE }}>
              {["Overview", "Catalogue", "Audit", "Repricer", "Labels", "Batch print", "Settings"].map((item, index) => (
                <p
                  key={item}
                  className="rounded px-1.5 py-1 text-[10px] font-medium"
                  style={
                    index === 4
                      ? { background: INK, color: PAPER }
                      : { color: "rgba(18,17,15,0.55)" }
                  }
                >
                  {item}
                </p>
              ))}
            </div>
            {/* canvas */}
            <div className="min-w-0 flex-1 p-5 sm:p-7" style={{ background: "#e9e4d9" }}>
              <Specimen />
              <div className="mt-5 flex items-center gap-2">
                <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "rgba(11,107,58,0.12)", color: GREEN }}>
                  ● Ready to print
                </span>
                <span className="rounded-full px-2.5 py-1 font-mono text-[10px]" style={{ background: "rgba(18,17,15,0.07)", color: "rgba(18,17,15,0.7)" }}>
                  406 × 203 dots · 203 dpi
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="absolute -right-3 -bottom-5 hidden rotate-[2deg] rounded-xl px-4 py-3 shadow-xl sm:block" style={{ background: GOLD, color: INK }}>
        <p className="text-[10px] font-bold tracking-[0.16em] uppercase">Batch run</p>
        <p className="text-sm font-semibold">500 labels · 0 errors</p>
      </div>
    </div>
  );
}

export function SiteHome() {
  return (
    <div className="site">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b backdrop-blur-md" style={{ borderColor: LINE, background: "rgba(245,241,232,0.86)" }}>
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <a href="/" aria-label="STK-ADJ home" className="shrink-0">
            <Mark />
          </a>
          <nav className="hidden items-center gap-7 text-[14px] font-medium md:flex" aria-label="Website">
            <a href="#why" className="opacity-70 transition-opacity hover:opacity-100">
              Why STK-ADJ
            </a>
            <a href="#workflow" className="opacity-70 transition-opacity hover:opacity-100">
              Workflow
            </a>
            <a href="#modules" className="opacity-70 transition-opacity hover:opacity-100">
              Modules
            </a>
            <a href="#printing" className="opacity-70 transition-opacity hover:opacity-100">
              Printing
            </a>
          </nav>
          <a
            href="/app"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-5 text-[14px] font-semibold transition-transform hover:-translate-y-0.5"
            style={{ background: INK, color: PAPER }}
          >
            Open the app
            <ArrowUpRight className="size-4" />
          </a>
        </div>
      </header>

      {/* Hero */}
      <section className="site-lines relative">
        <div className="mx-auto grid max-w-6xl items-center gap-14 px-5 pt-16 pb-20 sm:px-8 sm:pt-24 sm:pb-28 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
          <div className="site-rise">
            <p className="site-eyebrow inline-flex items-center gap-2.5" style={{ color: "rgba(18,17,15,0.65)" }}>
              <span className="h-px w-8" style={{ background: GOLD }} />
              Stock operations, one desk
            </p>
            <h1 className="site-display mt-6 text-[clamp(2.9rem,7.4vw,5.9rem)]">
              Every stock adjustment, from <span style={{ color: "rgba(18,17,15,0.42)" }}>document</span> to{" "}
              <span className="relative inline-block">
                label
                <span aria-hidden className="absolute -bottom-1 left-0 h-2 w-full rounded-full sm:h-2.5" style={{ background: GOLD }} />
              </span>
              .
            </h1>
            <p className="mt-7 max-w-xl text-[17px] leading-relaxed sm:text-[19px]" style={{ color: "rgba(18,17,15,0.68)" }}>
              STK-ADJ turns supplier documents, messy masterlists and floor counts into clean, checked stock
              changes, then prints the barcode labels your shelves need.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <a
                href="/app"
                className="inline-flex h-12 items-center gap-2 rounded-full px-7 text-[15px] font-semibold transition-transform hover:-translate-y-0.5"
                style={{ background: INK, color: PAPER }}
              >
                Open the app
                <ArrowRight className="size-4" />
              </a>
              <a
                href="#modules"
                className="inline-flex h-12 items-center gap-2 rounded-full border px-7 text-[15px] font-semibold transition-colors hover:bg-black/5"
                style={{ borderColor: "rgba(18,17,15,0.22)", color: INK }}
              >
                See the modules
              </a>
            </div>
            <dl className="mt-12 grid max-w-lg grid-cols-3 gap-6 border-t pt-6" style={{ borderColor: LINE }}>
              {PROOF.map((item) => (
                <div key={item.label}>
                  <dt className="sr-only">{item.label}</dt>
                  <dd className="text-[26px] leading-none font-semibold tracking-tight sm:text-[30px]">{item.value}</dd>
                  <dd className="mt-1.5 text-[12px] leading-snug" style={{ color: "rgba(18,17,15,0.6)" }}>
                    {item.label}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="site-rise site-rise-2 lg:pl-2">
            <HeroMock />
          </div>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="scroll-mt-20 border-t" style={{ borderColor: LINE, background: PAPER }}>
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
          <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
            <div>
              <p className="site-eyebrow" style={{ color: GREEN }}>
                Why STK-ADJ
              </p>
              <h2 className="site-display mt-4 text-[clamp(2.2rem,4.6vw,3.8rem)]">
                Less chasing. <br />
                More <span style={{ color: "rgba(18,17,15,0.42)" }}>certainty.</span>
              </h2>
              <p className="mt-5 max-w-md text-[16px] leading-relaxed" style={{ color: "rgba(18,17,15,0.65)" }}>
                Retail stock work breaks in small places: a wrong cost, a negative count, a label that prints too
                light. STK-ADJ is built to find those places early.
              </p>
            </div>
            <div className="grid gap-px overflow-hidden rounded-[1.4rem] border sm:grid-cols-2" style={{ background: LINE, borderColor: LINE }}>
              {FEATURES.map((feature) => (
                <article key={feature.n} className="p-6 sm:p-7" style={{ background: PAPER }}>
                  <p className="font-mono text-[11px]" style={{ color: GOLD }}>
                    {feature.n}
                  </p>
                  <h3 className="mt-4 text-[19px] leading-tight font-semibold tracking-tight">{feature.title}</h3>
                  <p className="mt-2.5 text-[14px] leading-relaxed" style={{ color: "rgba(18,17,15,0.65)" }}>
                    {feature.body}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section id="workflow" className="scroll-mt-20 px-3 sm:px-5">
        <div className="site-ink-lines mx-auto max-w-6xl overflow-hidden rounded-[1.8rem] px-5 py-16 sm:rounded-[2.4rem] sm:px-12 sm:py-24" style={{ background: INK, color: PAPER }}>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="site-eyebrow" style={{ color: GOLD }}>
                The workflow
              </p>
              <h2 className="site-display mt-4 max-w-2xl text-[clamp(2.2rem,5vw,4.2rem)]">
                Four steps. <span style={{ color: "rgba(245,241,232,0.42)" }}>No loose ends.</span>
              </h2>
            </div>
            <p className="max-w-xs text-[14px] leading-relaxed" style={{ color: "rgba(245,241,232,0.6)" }}>
              Each step gives the next one what it needs. Nothing is retyped.
            </p>
          </div>
          <ol className="mt-14 grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
            {STEPS.map((step) => (
              <li key={step.n} className="border-t pt-5" style={{ borderColor: "rgba(245,241,232,0.18)" }}>
                <p className="font-mono text-[12px]" style={{ color: GOLD }}>
                  {step.n}
                </p>
                <h3 className="mt-3 text-[21px] leading-tight font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-2.5 text-[14px] leading-relaxed" style={{ color: "rgba(245,241,232,0.62)" }}>
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Modules */}
      <section id="modules" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="site-eyebrow" style={{ color: GREEN }}>
                What is inside
              </p>
              <h2 className="site-display mt-4 max-w-2xl text-[clamp(2.2rem,4.6vw,3.8rem)]">
                One workspace, <span style={{ color: "rgba(18,17,15,0.42)" }}>seven groups.</span>
              </h2>
            </div>
            <a
              href="/app"
              className="inline-flex w-fit items-center gap-1.5 text-[14px] font-semibold underline decoration-2 underline-offset-4 transition-colors hover:opacity-70"
              style={{ textDecorationColor: GOLD }}
            >
              Open the workspace
              <ArrowUpRight className="size-4" />
            </a>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {NAV.map((group, index) => {
              const Icon = group.icon;
              const shown = group.items.slice(0, 5);
              const rest = group.items.length - shown.length;
              const wide = index === 0 || index === NAV.length - 1;
              return (
                <article
                  key={group.group}
                  className={`flex flex-col rounded-[1.3rem] border p-6 ${wide ? "sm:col-span-2 lg:col-span-3 lg:flex-row lg:items-center lg:gap-8" : ""}`}
                  style={{ borderColor: LINE, background: index % 2 === 0 ? "rgba(255,255,255,0.4)" : "transparent" }}
                >
                  <div className={wide ? "lg:w-72 lg:shrink-0" : ""}>
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 place-items-center rounded-xl" style={{ background: INK, color: GOLD }}>
                        <Icon className="size-[18px]" />
                      </span>
                      <div>
                        <p className="font-mono text-[10px]" style={{ color: "rgba(18,17,15,0.45)" }}>
                          {String(group.items.length).padStart(2, "0")} modules
                        </p>
                        <h3 className="text-[20px] leading-tight font-semibold tracking-tight">{group.group}</h3>
                      </div>
                    </div>
                    <p className="mt-3 text-[14px] leading-relaxed" style={{ color: "rgba(18,17,15,0.62)" }}>
                      {group.blurb}
                    </p>
                  </div>
                  <ul className={`mt-5 flex flex-wrap gap-1.5 ${wide ? "lg:mt-0" : ""}`}>
                    {shown.map((item) => (
                      <li
                        key={item.id}
                        className="rounded-full border px-3 py-1.5 text-[12.5px] font-medium"
                        style={{ borderColor: "rgba(18,17,15,0.14)", background: PAPER }}
                      >
                        {item.label}
                      </li>
                    ))}
                    {rest > 0 ? (
                      <li className="rounded-full px-3 py-1.5 text-[12.5px] font-medium" style={{ background: "rgba(18,17,15,0.07)", color: "rgba(18,17,15,0.6)" }}>
                        +{rest} more
                      </li>
                    ) : null}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Printing / label designer */}
      <section id="printing" className="scroll-mt-20 border-t" style={{ borderColor: LINE }}>
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-2 lg:gap-16">
          <div>
            <p className="site-eyebrow" style={{ color: GREEN }}>
              Label designer
            </p>
            <h2 className="site-display mt-4 text-[clamp(2.2rem,4.6vw,3.8rem)]">
              Labels that print right the <span style={{ color: GREEN }}>first time.</span>
            </h2>
            <p className="mt-5 max-w-lg text-[16px] leading-relaxed" style={{ color: "rgba(18,17,15,0.66)" }}>
              A full drag-and-drop designer that speaks the same language as the printer. What you see on the
              dot grid is what the Zebra prints.
            </p>
            <ul className="mt-8 space-y-4">
              {PRINT_POINTS.map((point) => (
                <li key={point} className="flex gap-3 text-[15px] leading-snug">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full" style={{ background: GREEN, color: PAPER }}>
                    <Check className="size-3" />
                  </span>
                  <span style={{ color: "rgba(18,17,15,0.82)" }}>{point}</span>
                </li>
              ))}
            </ul>
            <a
              href="/app"
              className="mt-9 inline-flex h-12 items-center gap-2 rounded-full px-7 text-[15px] font-semibold transition-transform hover:-translate-y-0.5"
              style={{ background: GREEN, color: PAPER }}
            >
              Design a label
              <ArrowRight className="size-4" />
            </a>
          </div>
          <div className="site-ink-lines rounded-[1.6rem] p-5 sm:p-8" style={{ background: INK }}>
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-[11px]" style={{ color: "rgba(245,241,232,0.55)" }}>
                label.zpl — live output
              </p>
              <span className="rounded-full px-2.5 py-1 text-[10px] font-semibold" style={{ background: "rgba(201,162,74,0.18)", color: GOLD }}>
                ^XA
              </span>
            </div>
            <pre className="mt-4 overflow-x-auto font-mono text-[11.5px] leading-6 sm:text-[12.5px]" style={{ color: "rgba(245,241,232,0.86)" }}>
              {`^XA
^CI28
^PW406
^LL203
^MNV
^FO24,20^A0N,34,34^FDNorthgate Retail^FS
^FO24,62^A0N,48,48^FDBlack Canvas Tote^FS
^FO24,120^BCN,90,N,N,N^FD0884210004521^FS
^FO300,20^BQN,2,5^FDQA,8842-BLK^FS
^XZ`}
            </pre>
            <div className="mt-6 rotate-[1.5deg]">
              <Specimen />
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-3 pb-20 sm:px-5 sm:pb-28">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-8 overflow-hidden rounded-[1.8rem] px-6 py-12 sm:rounded-[2.4rem] sm:px-14 sm:py-16 md:flex-row md:items-center md:justify-between" style={{ background: PAPER, border: `1px solid ${LINE}` }}>
          <div>
            <p className="site-eyebrow" style={{ color: GREEN }}>
              Ready when you are
            </p>
            <h2 className="site-display mt-3 max-w-2xl text-[clamp(2rem,4.4vw,3.6rem)]">
              Open the app. <span style={{ color: "rgba(18,17,15,0.42)" }}>Your stock is waiting.</span>
            </h2>
          </div>
          <a
            href="/app"
            className="inline-flex h-14 shrink-0 items-center gap-2 rounded-full px-8 text-[16px] font-semibold shadow-lg transition-transform hover:-translate-y-0.5"
            style={{ background: INK, color: PAPER }}
          >
            Open the app
            <ArrowUpRight className="size-5" style={{ color: GOLD }} />
          </a>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t" style={{ borderColor: LINE }}>
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1.3fr_1fr_1fr]">
          <div>
            <Mark />
            <p className="mt-4 max-w-xs text-[13.5px] leading-relaxed" style={{ color: "rgba(18,17,15,0.6)" }}>
              Stock adjustment, auditing and label printing for retail inventory teams. Built for the desktop and
              the web.
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] uppercase" style={{ color: "rgba(18,17,15,0.5)" }}>
              Workspace
            </p>
            <ul className="mt-4 space-y-2.5 text-[14px]">
              <li>
                <a href="/app" className="hover:underline hover:underline-offset-4">
                  Open the app
                </a>
              </li>
              <li>
                <a href="#modules" className="hover:underline hover:underline-offset-4">
                  Modules
                </a>
              </li>
              <li>
                <a href="#printing" className="hover:underline hover:underline-offset-4">
                  Label designer
                </a>
              </li>
            </ul>
          </div>
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] uppercase" style={{ color: "rgba(18,17,15,0.5)" }}>
              Groups
            </p>
            <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 text-[14px]">
              {NAV.map((group) => (
                <li key={group.group}>
                  <a href="#modules" className="hover:underline hover:underline-offset-4">
                    {group.group}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="border-t" style={{ borderColor: LINE }}>
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-6 text-[12.5px] sm:flex-row sm:items-center sm:justify-between sm:px-8" style={{ color: "rgba(18,17,15,0.55)" }}>
            <p>© {new Date().getFullYear()} STK-ADJ. All rights reserved.</p>
            <p className="font-mono text-[11px]">ZPL II · 203 / 300 dpi · Zebra ready</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default SiteHome;
