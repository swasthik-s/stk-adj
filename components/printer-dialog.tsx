"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Cable, Check, Loader2, Printer, RefreshCw, Usb } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DirectPrintError,
  HPRT_GLORY_L,
  USUAL_BAUD_RATES,
  authorizedSerialPorts,
  authorizedUsbDevices,
  connectSerialPort,
  connectUsbDevice,
  connectUsbPrinter,
  describeSerialPort,
  describeUsbDevice,
  isSecurePrintContext,
  isWebSerialSupported,
  isWebUsbSupported,
  requestSerialPrinter,
  requestUsbPrinter,
} from "@/lib/direct-print";
import type { DirectPrinter, SerialPortLike, SerialSettings, UsbDeviceLike } from "@/lib/direct-print";
import {
  capabilitySummary,
  clearDesktopPrinter,
  desktopPrinter,
  desktopSelection,
  isDesktopHost,
  listDesktopPrinters,
  onDesktopPrintersChanged,
  portLabel,
  selectDesktopPrinter,
} from "@/lib/desktop-printers";
import type { DesktopPrinterInfo } from "@/lib/desktop-printers";
import { cn } from "@/lib/utils";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  printer: DirectPrinter | null;
  onConnected: (printer: DirectPrinter) => void;
  onDisconnected: () => void;
};

function hex4(value: number) {
  return `0x${value.toString(16).padStart(4, "0")}`;
}

function transportName(printer: DirectPrinter) {
  if (printer.transport === "spooler") return "Windows spooler (RAW)";
  if (printer.transport === "serial") return "Web Serial";
  return "WebUSB bulk OUT";
}

type Failure = {
  message: string;
  cancelled: boolean;
  /** DOMException name exactly as the browser reported it. */
  domName?: string;
  /** The browser call that failed, plus the raw DOMException text. */
  context?: string;
  hint?: string;
};

function failure(error: unknown): Failure {
  if (error instanceof DirectPrintError) {
    const context = [
      error.operation ? `while ${error.operation}` : null,
      error.domDetail || null,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      message: error.message,
      cancelled: error.code === "cancelled",
      domName: error.domName,
      context: context || undefined,
      hint: error.hint,
    };
  }
  if (error instanceof Error) {
    return { message: error.message, cancelled: false, domName: error.name, context: error.message };
  }
  return { message: "The printer could not be opened", cancelled: false };
}

export function PrinterDialog({ open, onOpenChange, printer, onConnected, onDisconnected }: Props) {
  const [busy, setBusy] = useState<"usb" | "serial" | "queue" | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [flowControl, setFlowControl] = useState<SerialSettings["flowControl"]>("none");
  const [usbDevices, setUsbDevices] = useState<UsbDeviceLike[]>([]);
  const [serialPorts, setSerialPorts] = useState<SerialPortLike[]>([]);
  const [queues, setQueues] = useState<DesktopPrinterInfo[]>([]);
  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null);
  const [selectionReason, setSelectionReason] = useState<"ok" | "changed" | "missing" | "none">("none");
  const [scanning, setScanning] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const desktop = isDesktopHost();
  const usbSupported = isWebUsbSupported();
  const serialSupported = isWebSerialSupported();
  const secure = isSecurePrintContext();

  const refreshQueues = useCallback(async (refresh: boolean) => {
    try {
      const [found, saved] = await Promise.all([listDesktopPrinters(refresh), desktopSelection()]);
      setQueues(found);
      setSelectedQueueId(saved.reason === "ok" && saved.printer ? saved.printer.id : null);
      setSelectionReason(saved.reason);
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setScanning(false);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    if (desktop) {
      // Subscribe first, then scan in a microtask: the engine polls Windows and
      // this only reacts when a queue appears, moves port or changes driver, so
      // the operator is asked again only when the hardware actually changed.
      const stop = onDesktopPrintersChanged((payload) => {
        setQueues(payload.queues);
        void desktopSelection().then((saved) => {
          setSelectedQueueId(saved.reason === "ok" && saved.printer ? saved.printer.id : null);
          setSelectionReason(saved.reason);
        });
      });

      void (async () => {
        await Promise.resolve();
        await refreshQueues(true);
      })();

      return stop;
    }

    let live = true;
    void (async () => {
      const [usb, serial] = await Promise.all([authorizedUsbDevices(), authorizedSerialPorts()]);
      if (!live) return;
      setUsbDevices(usb);
      setSerialPorts(serial);
    })();
    return () => {
      live = false;
    };
  }, [open, desktop, refreshQueues]);

  async function run(kind: "usb" | "serial", connect: () => Promise<DirectPrinter>) {
    setBusy(kind);
    setError(null);
    setNote(null);
    try {
      const next = await connect();
      onConnected(next);
      onOpenChange(false);
    } catch (caught) {
      const result = failure(caught);
      if (result.cancelled) setNote(result.message);
      else setError(result);
    } finally {
      setBusy(null);
    }
  }

  async function chooseQueue(info: DesktopPrinterInfo) {
    setBusy("queue");
    setError(null);
    setNote(null);
    try {
      await selectDesktopPrinter(info.id);
      setSelectedQueueId(info.id);
      setSelectionReason("ok");
      onConnected(desktopPrinter(info));
      onOpenChange(false);
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    const current = printer;
    onDisconnected();
    if (desktop) await clearDesktopPrinter();
    if (current) await current.close();
  }

  const selectionNote =
    selectionReason === "missing"
      ? "The printer saved earlier is no longer installed. Pick the queue to use from now on."
      : selectionReason === "changed"
        ? "The saved printer changed (driver or port). Confirm the queue to keep it as the one-time default."
        : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect a printer</DialogTitle>
          <DialogDescription>
            {desktop
              ? "Labels are sent as raw ZPL to the selected Windows print queue. The browser print dialog is never used."
              : "Labels are sent as raw ZPL straight to the printer over USB or serial. The browser print dialog is never used."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {!secure && !desktop ? (
            <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-[11px] leading-relaxed">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
              Direct printing requires a secure context. Open the app over https or from localhost.
            </p>
          ) : null}

          {printer ? (
            <div className="rounded-md border border-border p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        printer.isOpen() ? "bg-emerald-500" : "bg-muted-foreground/50",
                      )}
                    />
                    {printer.name}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">{printer.detail}</p>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Transport: {transportName(printer)} ·{" "}
                    {printer.isOpen() ? "connection open" : "connection closed"}
                  </p>
                </div>
                <Button variant="outline" size="sm" className="h-7 shrink-0 text-[11px]" onClick={() => void disconnect()}>
                  Disconnect
                </Button>
              </div>
            </div>
          ) : null}

          {desktop ? (
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <Printer className="size-3.5" />
                  Windows printer
                </p>
                <span className="rounded border border-border px-1.5 py-0.5 text-[9px] font-medium tracking-wide text-muted-foreground uppercase">
                  {!loaded || scanning ? "scanning" : `${queues.length} detected`}
                </span>
              </div>

              {selectionNote ? <p className="text-[10px] leading-relaxed text-warning">{selectionNote}</p> : null}

              {loaded && queues.length === 0 && !scanning ? (
                <p className="text-[11px] text-muted-foreground">
                  No print queue found. Install the printer in Windows, then rescan.
                </p>
              ) : null}

              <div className="space-y-1">
                {queues.map((queue) => {
                  const isSelected = selectedQueueId === queue.id;
                  const unsupported = queue.capabilities.language !== "zpl";
                  return (
                    <button
                      key={queue.id}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void chooseQueue(queue)}
                      className={cn(
                        "flex w-full items-start justify-between gap-2 rounded border px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:opacity-50",
                        isSelected ? "border-foreground/30 bg-accent/40" : "border-border",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className="block truncate text-[11px]">{queue.name}</span>
                          {queue.isDefault ? (
                            <span className="rounded border border-border px-1 text-[9px] text-muted-foreground uppercase">
                              default
                            </span>
                          ) : null}
                          {queue.isOffline ? (
                            <span className="rounded border border-warning/50 px-1 text-[9px] text-warning uppercase">
                              offline
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-muted-foreground">
                          {queue.driver || "driver unknown"}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-muted-foreground">
                          {portLabel(queue)} · {capabilitySummary(queue)}
                        </span>
                        {unsupported && queue.warnings.length > 0 ? (
                          <span className="mt-0.5 block text-[10px] leading-relaxed text-warning">
                            {queue.warnings[0]}
                          </span>
                        ) : null}
                      </span>
                      {busy === "queue" && isSelected ? (
                        <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-muted-foreground" />
                      ) : (
                        <Check
                          className={cn(
                            "mt-0.5 size-3 shrink-0",
                            isSelected ? "text-foreground" : "text-transparent",
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setScanning(true);
                  void refreshQueues(true);
                }}
                className="flex items-center gap-1.5 text-[10px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
              >
                <RefreshCw className={cn("size-3", scanning && "animate-spin")} />
                Rescan print queues
              </button>

              <p className="text-[10px] leading-relaxed text-muted-foreground">
                The queue is detected from Windows with its driver, port, resolution and barcode support. Pick it once;
                the app reuses it until the printer is removed or its driver or port changes.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-medium">
                    <Usb className="size-3.5" />
                    USB printer
                  </p>
                  <span
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[9px] font-medium tracking-wide uppercase",
                      usbSupported ? "border-border text-muted-foreground" : "border-border text-muted-foreground/70",
                    )}
                  >
                    {usbSupported ? "WebUSB available" : "not supported"}
                  </span>
                </div>

                <Button
                  size="sm"
                  className="h-8 w-full text-xs"
                  disabled={!usbSupported || !secure || busy !== null}
                  onClick={() => void run("usb", () => connectUsbPrinter())}
                >
                  {busy === "usb" ? <Loader2 className="size-3.5 animate-spin" /> : <Usb className="size-3.5" />}
                  Select USB printer
                </Button>

                <button
                  type="button"
                  disabled={!usbSupported || !secure || busy !== null}
                  onClick={() => void run("usb", () => requestUsbPrinter())}
                  className="w-full text-[10px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
                >
                  Choose a different USB device
                </button>

                {usbDevices.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-[10px] tracking-[0.12em] text-muted-foreground uppercase">Already allowed</p>
                    {usbDevices.map((device, index) => {
                      const info = describeUsbDevice(device);
                      return (
                        <button
                          key={`${device.vendorId}-${device.productId}-${index}`}
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void run("usb", () => connectUsbDevice(device))}
                          className="flex w-full items-center justify-between gap-2 rounded border border-border px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:opacity-50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-[11px]">{info.name}</span>
                            <span className="block truncate font-mono text-[10px] text-muted-foreground">
                              {info.detail}
                            </span>
                          </span>
                          <Check className="size-3 shrink-0 text-muted-foreground" />
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  {HPRT_GLORY_L.label} ({hex4(HPRT_GLORY_L.vendorId)}:{hex4(HPRT_GLORY_L.productId)}) is
                  reused from the allowed list without reopening the chooser. The chooser only appears when no allowed
                  printer matches. Devices without a bulk OUT endpoint cannot receive ZPL and are rejected.
                </p>
              </div>

              <div className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-medium">
                    <Cable className="size-3.5" />
                    Serial port
                  </p>
                  <span className="rounded border border-border px-1.5 py-0.5 text-[9px] font-medium tracking-wide text-muted-foreground uppercase">
                    {serialSupported ? "Web Serial available" : "not supported"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">Baud rate</Label>
                    <Select value={String(baudRate)} onValueChange={(value) => setBaudRate(Number(value))}>
                      <SelectTrigger className="h-7 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {USUAL_BAUD_RATES.map((rate) => (
                          <SelectItem key={rate} value={String(rate)}>
                            {rate.toLocaleString()}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground">Flow control</Label>
                    <Select
                      value={flowControl}
                      onValueChange={(value) => setFlowControl(value as SerialSettings["flowControl"])}
                    >
                      <SelectTrigger className="h-7 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        <SelectItem value="hardware">RTS/CTS</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-full text-xs"
                  disabled={!serialSupported || !secure || busy !== null}
                  onClick={() => void run("serial", () => requestSerialPrinter({ baudRate, flowControl }))}
                >
                  {busy === "serial" ? <Loader2 className="size-3.5 animate-spin" /> : <Cable className="size-3.5" />}
                  Select serial port
                </Button>

                {serialPorts.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-[10px] tracking-[0.12em] text-muted-foreground uppercase">Already allowed</p>
                    {serialPorts.map((port, index) => (
                      <button
                        key={`serial-${index}`}
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void run("serial", () => connectSerialPort(port, { baudRate, flowControl }))}
                        className="flex w-full items-center justify-between gap-2 rounded border border-border px-2 py-1.5 text-left transition-colors hover:bg-accent disabled:opacity-50"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[11px]">Serial printer</span>
                          <span className="block truncate font-mono text-[10px] text-muted-foreground">
                            {describeSerialPort(port)}
                          </span>
                        </span>
                        <Check className="size-3 shrink-0 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                ) : null}

                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Serial printers use 8 data bits, 1 stop bit, no parity. Match the baud rate configured on the printer.
                </p>
              </div>
            </>
          )}

          {note ? <p className="text-[11px] text-muted-foreground">{note}</p> : null}
          {error ? (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-[11px] leading-relaxed">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <p>
                  {error.domName ? (
                    <span className="mr-1 font-mono text-[10px] text-destructive">{error.domName}</span>
                  ) : null}
                  {error.message}
                </p>
                {error.hint ? <p className="text-muted-foreground">{error.hint}</p> : null}
                {error.context ? (
                  <p className="font-mono text-[10px] break-words text-muted-foreground">{error.context}</p>
                ) : null}
                <p className="text-[10px] text-muted-foreground">
                  {desktop
                    ? "The Win32 result and the exact engine call were also written to the app console."
                    : "The exact DOMException name and message were also written to the browser console."}
                </p>
              </div>
            </div>
          ) : null}

          <p className="text-[10px] leading-relaxed text-muted-foreground">
            {desktop
              ? "The queue receives the ZPL with datatype RAW, so the bytes reach the printer untouched. No browser print dialog, no PDF, no rasterization."
              : "No local print server, extension or driver bridge is involved. If the printer is not reachable through WebUSB or Web Serial, use the .prn download instead."}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
