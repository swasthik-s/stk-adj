"use client";

import { DirectPrintError } from "@/lib/direct-print";
import type { DirectPrinter, PrintTransport, ProgressHandler, TransmissionResult } from "@/lib/direct-print";

/**
 * Renderer side of the desktop print engine.
 *
 * In the Electron app the engine lives in the main process and talks to Windows
 * print queues; in a browser `desktopBridge()` is null and the WebUSB/Web Serial
 * code in lib/direct-print.ts is used instead. Both paths satisfy DirectPrinter,
 * so the batch screen and the printer dialog do not branch on transport.
 */

export type PrinterLanguage = "zpl" | "tspl" | "epl" | "cpl" | "pplb" | "raster" | "unknown";
export type PrinterPortKind = "usb" | "lpt" | "serial" | "network" | "virtual" | "unknown";

export type PrinterCapabilities = {
  model: string | null;
  profileId: string | null;
  language: PrinterLanguage;
  dpi: number;
  dotsPerMillimeter: number;
  maxWidthMm: number;
  barcodes: string[];
  confidence: "model" | "driver" | "assumed";
  notes: string[];
};

export type DesktopPrinterInfo = {
  id: string;
  name: string;
  driver: string;
  port: string;
  portKind: PrinterPortKind;
  isDefault: boolean;
  isOffline: boolean;
  status: string;
  shared: boolean;
  shareName: string | null;
  fingerprint: string;
  capabilities: PrinterCapabilities;
  warnings: string[];
};

export type DesktopSelection = {
  reason: "ok" | "changed" | "missing" | "none";
  printer: DesktopPrinterInfo | null;
  saved: {
    printerId: string;
    fingerprint: string;
    name: string;
    updatedAt?: string;
  } | null;
};

export type DesktopPrintResult = {
  bytes: number;
  chunks: number;
  milliseconds: number;
  transport: string;
  /** Set when the operator saved the job as a .prn file. */
  savedTo?: string | null;
};

type BridgeResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string; hint?: string; win32?: number };

type DesktopBridge = {
  version: string;
  platform: string;
  arch: string;
  printerEngine: string;
  app?: {
    print: () => Promise<BridgeResult<{ printed: boolean }>>;
  };
  printers: {
    list: (options?: { refresh?: boolean }) => Promise<BridgeResult<DesktopPrinterInfo[]>>;
    selection: () => Promise<BridgeResult<DesktopSelection>>;
    select: (printerId: string) => Promise<BridgeResult<{ printer: DesktopPrinterInfo }>>;
    clear: () => Promise<BridgeResult<{ ok: boolean }>>;
    probe: (printerId: string) => Promise<BridgeResult<{ ok: boolean; win32: number }>>;
    print: (printerId: string, base64: string) => Promise<BridgeResult<DesktopPrintResult>>;
    onChanged: (listener: (payload: { queues: DesktopPrinterInfo[]; signature: string }) => void) => () => void;
  };
  updates?: {
    check: () => Promise<{ ok: boolean; state: DesktopUpdateState }>;
    state: () => Promise<{ ok: boolean; state: DesktopUpdateState }>;
    install: () => Promise<{ ok: boolean; detail?: string }>;
    onState: (listener: (payload: DesktopUpdateState) => void) => () => void;
  };
};

export type DesktopUpdateState = {
  state: "idle" | "checking" | "downloading" | "ready" | "current" | "error";
  version: string;
  percent: number;
  message: string;
};

declare global {
  interface Window {
    stkDesktop?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.stkDesktop ?? null;
}

/** True only inside the packaged/desktop host. */
export function isDesktopHost(): boolean {
  return desktopBridge() !== null;
}

function unwrap<T>(result: BridgeResult<T>): T {
  if (result.ok) return result.value;
  throw new DirectPrintError(describeCode(result.code), result.message, {
    operation: "the print engine",
    domName: result.win32 ? `Win32 ${result.win32}` : result.code,
    domMessage: result.message,
    hint: result.hint,
  });
}

function describeCode(code: string): "open" | "cancelled" | "transfer" | "disconnected" | "unsupported" | "empty" | "interface" {
  switch (code) {
    case "cancelled":
      return "cancelled";
    case "missing":
      return "disconnected";
    case "empty":
      return "empty";
    case "unsupported":
      return "unsupported";
    case "enumeration":
    case "helper":
      return "open";
    default:
      return "transfer";
  }
}

export async function listDesktopPrinters(refresh = false): Promise<DesktopPrinterInfo[]> {
  const bridge = desktopBridge();
  if (!bridge) return [];
  return unwrap(await bridge.printers.list({ refresh }));
}

export async function desktopSelection(): Promise<DesktopSelection> {
  const bridge = desktopBridge();
  if (!bridge) return { reason: "none", printer: null, saved: null };
  return unwrap(await bridge.printers.selection());
}

export async function selectDesktopPrinter(printerId: string): Promise<DesktopPrinterInfo> {
  const bridge = desktopBridge();
  if (!bridge) throw new DirectPrintError("unsupported", "Printer selection is only available in the desktop app.");
  const result = unwrap(await bridge.printers.select(printerId));
  return result.printer;
}

export async function clearDesktopPrinter(): Promise<void> {
  const bridge = desktopBridge();
  if (!bridge) return;
  unwrap(await bridge.printers.clear());
}

export async function probeDesktopPrinter(printerId: string): Promise<{ ok: boolean; win32: number }> {
  const bridge = desktopBridge();
  if (!bridge) return { ok: false, win32: 0 };
  return unwrap(await bridge.printers.probe(printerId));
}

/** Print the current page with the Windows print dialog. False in a browser. */
export async function printDesktopDocument(): Promise<boolean> {
  const bridge = desktopBridge();
  if (!bridge?.app) return false;
  unwrap(await bridge.app.print());
  return true;
}

export function onDesktopPrintersChanged(
  listener: (payload: { queues: DesktopPrinterInfo[]; signature: string }) => void,
): () => void {
  const bridge = desktopBridge();
  if (!bridge) return () => {};
  return bridge.printers.onChanged(listener);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function capabilitySummary(info: DesktopPrinterInfo): string {
  const { capabilities } = info;
  const parts = [
    capabilities.language === "unknown" ? "firmware unknown" : capabilities.language.toUpperCase(),
    `${capabilities.dpi} dpi`,
    `${capabilities.maxWidthMm} mm`,
  ];
  if (capabilities.confidence === "assumed") parts.push("assumed");
  return parts.join(" · ");
}

export function portLabel(info: DesktopPrinterInfo): string {
  const kind =
    info.portKind === "usb"
      ? "USB"
      : info.portKind === "lpt"
        ? "parallel"
        : info.portKind === "serial"
          ? "serial"
          : info.portKind === "network"
            ? "network"
            : info.portKind === "virtual"
              ? "virtual"
              : "port";
  return `${kind} ${info.port}`.trim();
}

/** Adapt a detected queue to the DirectPrinter contract the UI already uses. */
export function desktopPrinter(info: DesktopPrinterInfo): DirectPrinter {
  const bridge = desktopBridge();
  const transport: PrintTransport = "spooler";
  let open = true;

  return {
    id: info.id,
    transport,
    name: info.name,
    detail: `${info.driver || "driver unknown"} · ${portLabel(info)} · ${capabilitySummary(info)}`,
    isOpen: () => open && bridge !== null,
    write: async (zpl: string, onProgress?: ProgressHandler): Promise<TransmissionResult> => {
      if (!bridge) {
        throw new DirectPrintError("unsupported", "The desktop print engine is not available in this browser.");
      }
      const bytes = new TextEncoder().encode(zpl);
      onProgress?.(0, bytes.length);
      const result = unwrap(await bridge.printers.print(info.id, toBase64(bytes)));
      onProgress?.(result.bytes, result.bytes);
      return {
        bytes: result.bytes,
        chunks: result.chunks,
        milliseconds: result.milliseconds,
        savedTo: result.savedTo ?? null,
      };
    },
    close: async () => {
      open = false;
    },
  };
}

/** Restore the saved one-time choice, if it is still the same printer. */
export async function restoreDesktopPrinter(): Promise<DirectPrinter | null> {
  if (!desktopBridge()) return null;
  try {
    const selection = await desktopSelection();
    if (selection.reason === "ok" && selection.printer) return desktopPrinter(selection.printer);
  } catch {
    /* the dialog explains the failure when it opens */
  }
  return null;
}
