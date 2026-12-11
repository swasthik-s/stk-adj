/**
 * Browser-native direct printing for raw ZPL.
 *
 * Two independent transports:
 *  - WebUSB      → bulk OUT transfers on a printer-class (or vendor-specific) interface.
 *  - Web Serial  → raw bytes over a COM / tty port with explicit serial settings.
 *
 * Nothing here rewrites the job: the caller's exact ZPL bytes are written to the
 * device. There is no print dialog, no iframe and no PDF conversion.
 *
 * WebUSB and Web Serial are separate APIs and are treated as such. A device that
 * only exposes HID, or a printer with no bulk OUT endpoint, cannot be used through
 * WebUSB and is reported as a limitation instead of being routed somewhere else.
 *
 * Every failed browser call is logged with its exact DOMException name and message
 * and surfaced with a cause-specific explanation. A single generic "the browser
 * blocked it" message is deliberately not used: SecurityError from
 * requestDevice(), from open() and from claimInterface() mean different things.
 */

export type PrintTransport = "usb" | "serial" | "spooler";

export type ProgressHandler = (sent: number, total: number) => void;

export type TransmissionResult = {
  /** Bytes the transport accepted. */
  bytes: number;
  /** Number of individual writes. */
  chunks: number;
  /** Wall-clock duration of the transmission. */
  milliseconds: number;
  /** Path of the .prn file the operator chose to keep, when there is one. */
  savedTo?: string | null;
};

export type DirectPrintErrorCode =
  | "unsupported"
  | "insecure"
  | "cancelled"
  | "permission"
  | "activation"
  | "open"
  | "configuration"
  | "interface"
  | "transfer"
  | "disconnected"
  | "empty";

export type DirectPrintErrorInfo = {
  /** The browser call that failed, e.g. "open()" or "claimInterface(0)". */
  operation?: string;
  /** The exact DOMException name, if the failure came from the browser. */
  domName?: string;
  /** The exact DOMException message, if the browser provided one. */
  domMessage?: string;
  /** What the failure actually means and what to do about it. */
  hint?: string;
};

export class DirectPrintError extends Error {
  readonly code: DirectPrintErrorCode;
  readonly operation?: string;
  readonly domName?: string;
  readonly domMessage?: string;
  readonly hint?: string;

  constructor(code: DirectPrintErrorCode, message: string, info: DirectPrintErrorInfo = {}) {
    super(message);
    this.name = "DirectPrintError";
    this.code = code;
    this.operation = info.operation;
    this.domName = info.domName;
    this.domMessage = info.domMessage;
    this.hint = info.hint;
  }

  /** "SecurityError: Failed to open the device." — exactly as the browser reported it. */
  get domDetail(): string {
    if (!this.domName) return "";
    return this.domMessage ? `${this.domName}: ${this.domMessage}` : this.domName;
  }
}

export type DirectPrinter = {
  id: string;
  transport: PrintTransport;
  /** Human readable printer name for the UI. */
  name: string;
  /** VID/PID or port information. */
  detail: string;
  /** False after the device was unplugged or closed. */
  isOpen: () => boolean;
  /** Write the exact ZPL string to the device as UTF-8 bytes. */
  write: (zpl: string, onProgress?: ProgressHandler) => Promise<TransmissionResult>;
  /**
   * Send a query and collect the printer's answer. Only present when the
   * connection can read: WebUSB needs a bulk IN endpoint, Web Serial reads the
   * port. A Windows spooler job has no answer path.
   */
  read?: (query: string, options?: { timeoutMs?: number }) => Promise<string>;
  /** Release the interface / close the port. Safe to call twice. */
  close: () => Promise<void>;
};

export type SerialSettings = {
  baudRate: number;
  flowControl: "none" | "hardware";
};

export type UsbDeviceId = {
  vendorId: number;
  productId: number;
};

/** The label printer this app is normally wired to: HPRT Glory-L. */
export const HPRT_GLORY_L: UsbDeviceId & { label: string } = {
  vendorId: 0x2d1d,
  productId: 0x0707,
  label: "HPRT Glory-L",
};

export const USUAL_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;

const USB_CHUNK = 4096;
const SERIAL_CHUNK = 1024;

/* ------------------------------------------------------------------ *
 * Minimal structural types for the two APIs.
 *
 * Declaring them locally (instead of augmenting the DOM lib) keeps this file
 * independent of whichever TypeScript version the project installs.
 * ------------------------------------------------------------------ */

type UsbFilter = {
  vendorId?: number;
  productId?: number;
  classCode?: number;
  subclassCode?: number;
  protocolCode?: number;
  serialNumber?: string;
};

export type UsbEndpointLike = {
  endpointNumber: number;
  direction: "in" | "out";
  type: "bulk" | "interrupt" | "isochronous";
  packetSize: number;
};

export type UsbAlternateLike = {
  alternateSetting: number;
  interfaceClass: number;
  endpoints: UsbEndpointLike[];
};

export type UsbInterfaceLike = {
  interfaceNumber: number;
  alternates: UsbAlternateLike[];
  claimed: boolean;
};

export type UsbConfigurationLike = {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
};

type UsbTransferResult = {
  status: "ok" | "stall" | "babble";
  bytesWritten?: number;
};

type UsbTransferInResult = {
  status: "ok" | "stall" | "babble";
  data?: DataView;
};

export type UsbDeviceLike = {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: UsbConfigurationLike | null;
  configurations: UsbConfigurationLike[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (value: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface: (interfaceNumber: number) => Promise<void>;
  selectAlternateInterface: (interfaceNumber: number, alternateSetting: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: Uint8Array) => Promise<UsbTransferResult>;
  transferIn?: (endpointNumber: number, length: number) => Promise<UsbTransferInResult>;
  addEventListener: (type: "disconnect", listener: () => void) => void;
};

type UsbManagerLike = {
  requestDevice: (options: { filters: UsbFilter[] }) => Promise<UsbDeviceLike>;
  getDevices: () => Promise<UsbDeviceLike[]>;
};

export type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: {
    baudRate: number;
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: "none" | "even" | "odd";
    flowControl?: "none" | "hardware";
  }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
};

type SerialManagerLike = {
  requestPort: (options?: { filters?: { usbVendorId?: number }[] }) => Promise<SerialPortLike>;
  getPorts: () => Promise<SerialPortLike[]>;
};

function usbManager(): UsbManagerLike | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as unknown as { usb?: UsbManagerLike }).usb ?? null;
}

function serialManager(): SerialManagerLike | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as unknown as { serial?: SerialManagerLike }).serial ?? null;
}

export function isWebUsbSupported() {
  return usbManager() !== null;
}

export function isWebSerialSupported() {
  return serialManager() !== null;
}

export function isSecurePrintContext() {
  return typeof window !== "undefined" && window.isSecureContext;
}

export function isDisconnectError(error: unknown) {
  return error instanceof DirectPrintError && error.code === "disconnected";
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function hex4(value: number) {
  return `0x${value.toString(16).padStart(4, "0")}`;
}

function errorName(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { name?: unknown }).name)
    : "";
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message?: unknown }).message);
  }
  return String(error);
}

/** One log line per failure, with the exact DOMException name and message. */
function logFailure(target: "USB" | "serial", operation: string, error: unknown) {
  const name = errorName(error) || "Error";
  const message = errorMessage(error) || "(no message)";
  console.error(`[direct-print:${target}] ${operation} failed → ${name}: ${message}`, { error });
}

/** Run one browser call, log any failure with its exact DOMException, and translate it. */
async function step<T>(target: "USB" | "serial", operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    logFailure(target, operation, error);
    throw translate(error, target, operation);
  }
}

/**
 * Map a browser failure onto an actionable error.
 *
 * The messages differ per DOMException name and per operation, because the same
 * name means different things in different places (SecurityError from
 * requestDevice is about user activation; SecurityError from open() is the OS
 * refusing the handle). The original name and message are always preserved.
 */
function translate(error: unknown, target: "USB" | "serial", operation?: string): DirectPrintError {
  if (error instanceof DirectPrintError) {
    if (!error.operation && operation) {
      return new DirectPrintError(error.code, error.message, {
        operation,
        domName: error.domName,
        domMessage: error.domMessage,
        hint: error.hint,
      });
    }
    return error;
  }

  const name = errorName(error);
  const message = errorMessage(error);
  const info = { operation, domName: name || undefined, domMessage: message || undefined };
  const label = target === "USB" ? "USB" : "serial";
  const openingDevice = operation === "open()" || operation === "selectConfiguration()" ||
    operation?.startsWith("selectConfiguration(") === true ||
    operation?.startsWith("claimInterface(") === true ||
    operation?.startsWith("selectAlternateInterface(") === true;

  switch (name) {
    case "NotFoundError":
      if (operation === "requestDevice()" || operation === "requestPort()") {
        return new DirectPrintError(
          "cancelled",
          "No device was selected. The chooser was dismissed, or nothing attached matched the request.",
          info,
        );
      }
      return new DirectPrintError(
        "disconnected",
        `The ${label} device is no longer connected, or it no longer exposes the endpoint that was chosen. Reconnect it and connect again.`,
        info,
      );

    case "SecurityError":
      if (operation === "requestDevice()") {
        return new DirectPrintError(
          "activation",
          "Chrome refused to open the USB chooser (SecurityError). requestDevice() must run directly in the click handler with transient user activation, and the page must allow the \"usb\" permissions-policy feature.",
          {
            ...info,
            hint: "Reload the page, then click the button once and pick the printer in the chooser that appears. If this is embedded in another page, that page must not block the usb permission.",
          },
        );
      }
      if (openingDevice) {
        return new DirectPrintError(
          "permission",
          `The operating system refused the ${label} device handle (SecurityError) while ${operation}. This is not a website-permission problem.`,
          {
            ...info,
            hint: target === "USB"
              ? "On Windows, Chrome can only open a USB device that is bound to WinUSB.sys. A printer still bound to its normal vendor driver (usbprint.sys) is listed by getDevices() but always fails here; re-granting permission cannot fix it."
              : "Another process may hold the port. Close the printer software or terminal using it and try again.",
          },
        );
      }
      return new DirectPrintError(
        "permission",
        `The browser blocked the ${label} call ${operation ?? "unknown"} (SecurityError).`,
        info,
      );

    case "NotAllowedError":
      return new DirectPrintError(
        "permission",
        `Access to the ${label} device was denied (NotAllowedError) while ${operation ?? "connecting"}. Another tab, another application or the operating system owns it.`,
        {
          ...info,
          hint: `Close other tabs and printer tools using this ${label} device, then reconnect it.`,
        },
      );

    case "NetworkError":
      return new DirectPrintError(
        "disconnected",
        `The ${label} device stopped responding (NetworkError) while ${operation ?? "transferring"}. It was unplugged, reset, or the transfer was rejected.`,
        info,
      );

    case "InvalidStateError":
      return new DirectPrintError(
        "open",
        `The ${label} device is already open (InvalidStateError) while ${operation ?? "connecting"}. It is held by another tab, another app, or a previous connection in this tab.`,
        {
          ...info,
          hint: "Disconnect the current printer in this app, close other tabs using it, then connect again.",
        },
      );

    case "NotSupportedError":
      return new DirectPrintError(
        "interface",
        `The ${label} device does not support the requested operation (NotSupportedError) while ${operation ?? "connecting"}. No usable bulk OUT endpoint or setting was accepted.`,
        {
          ...info,
          hint: "The device may only expose HID or interrupt endpoints, which cannot carry raw ZPL through WebUSB.",
        },
      );

    case "AbortError":
      return new DirectPrintError(
        "transfer",
        `The ${label} operation was aborted (AbortError) while ${operation ?? "transferring"}.`,
        info,
      );

    case "TimeoutError":
      return new DirectPrintError(
        "transfer",
        `The ${label} device timed out (TimeoutError) while ${operation ?? "transferring"}. Check that it is online and idle.`,
        info,
      );

    default:
      return new DirectPrintError(
        "open",
        `${label} connection failed while ${operation ?? "connecting"}: ${message || "no details from the browser"}.`,
        info,
      );
  }
}

function assertSecureContext() {
  if (!isSecurePrintContext()) {
    throw new DirectPrintError(
      "insecure",
      "Direct printing needs a secure context. Serve the app over https, not http.",
    );
  }
}

async function writeChunks(
  bytes: Uint8Array,
  chunkSize: number,
  send: (chunk: Uint8Array) => Promise<number>,
  onProgress?: ProgressHandler,
): Promise<TransmissionResult> {
  const started = performance.now();
  let offset = 0;
  let chunks = 0;

  while (offset < bytes.byteLength) {
    const end = Math.min(offset + chunkSize, bytes.byteLength);
    const accepted = await send(bytes.subarray(offset, end));
    if (!Number.isFinite(accepted) || accepted <= 0) {
      throw new DirectPrintError("transfer", `The printer stopped accepting data at byte ${offset}.`);
    }
    offset += accepted;
    chunks += 1;
    onProgress?.(offset, bytes.byteLength);
  }

  return { bytes: offset, chunks, milliseconds: Math.round(performance.now() - started) };
}

function encodeZpl(zpl: string) {
  const bytes = new TextEncoder().encode(zpl);
  if (bytes.byteLength === 0) {
    throw new DirectPrintError("empty", "There is no ZPL to send.");
  }
  return bytes;
}

/** Stop reading when the printer sends the end-of-text marker (ETX). */
const ETX = "\x03";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * Read whatever the printer sends back until the timeout or the end marker.
 * transferIn() has no timeout of its own, so each read is raced with one.
 */
async function readUsbAnswer(
  device: UsbDeviceLike,
  endpointNumber: number,
  timeoutMs: number,
): Promise<string> {
  const transferIn = device.transferIn;
  if (!transferIn) return "";
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + Math.max(200, timeoutMs);
  while (Date.now() < deadline) {
    const wait = Math.max(80, deadline - Date.now());
    const result = await Promise.race([
      transferIn.call(device, endpointNumber, 256),
      sleep(wait).then(() => null),
    ]);
    if (!result || result.status !== "ok" || !result.data || result.data.byteLength === 0) break;
    text += decoder.decode(result.data);
    if (text.includes(ETX)) break;
  }
  return text;
}

/** Same idea over Web Serial, using the port's readable stream. */
async function readSerialAnswer(port: SerialPortLike, timeoutMs: number): Promise<string> {
  if (!port.readable) return "";
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + Math.max(200, timeoutMs);
  try {
    while (Date.now() < deadline) {
      const wait = Math.max(80, deadline - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        sleep(wait).then(() => null),
      ]);
      if (!chunk || chunk.done || !chunk.value || chunk.value.byteLength === 0) break;
      text += decoder.decode(chunk.value);
      if (text.includes(ETX)) break;
    }
  } catch (error) {
    logFailure("serial", "reader.read()", error);
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* the stream may already be closed */
    }
    try {
      reader.releaseLock();
    } catch {
      /* the lock is released with the stream */
    }
  }
  return text;
}

/* ------------------------------------------------------------------ *
 * WebUSB
 * ------------------------------------------------------------------ */

type UsbCandidate = {
  iface: UsbInterfaceLike;
  alt: UsbAlternateLike;
  endpoint: UsbEndpointLike;
};

function activeConfiguration(device: UsbDeviceLike): UsbConfigurationLike | null {
  return device.configuration ?? device.configurations[0] ?? null;
}

/** Every bulk OUT endpoint the device offers, printer-class (7) interfaces first. */
function bulkOutCandidates(device: UsbDeviceLike): UsbCandidate[] {
  const configuration = activeConfiguration(device);
  if (!configuration) return [];

  const candidates: UsbCandidate[] = [];
  for (const iface of configuration.interfaces) {
    for (const alt of iface.alternates) {
      const endpoint = alt.endpoints.find((item) => item.direction === "out" && item.type === "bulk");
      if (endpoint) candidates.push({ iface, alt, endpoint });
    }
  }

  // Printer-class interfaces first, then standard alternate setting order.
  return candidates.sort(
    (a, b) =>
      Number(b.alt.interfaceClass === 7) - Number(a.alt.interfaceClass === 7) ||
      a.alt.alternateSetting - b.alt.alternateSetting,
  );
}

/** Readable dump of what the device actually exposes, for diagnosis. */
function interfaceSummary(device: UsbDeviceLike): string {
  const configuration = activeConfiguration(device);
  if (!configuration) return "no configuration reported";
  return configuration.interfaces
    .flatMap((iface) =>
      iface.alternates.map((alt) => {
        const endpoints = alt.endpoints
          .map((ep) => `${ep.endpointNumber}${ep.direction === "out" ? "OUT" : "IN"} ${ep.type} ${ep.packetSize}B`)
          .join(", ");
        return `iface ${iface.interfaceNumber}/alt ${alt.alternateSetting} class ${alt.interfaceClass}: ${endpoints || "no endpoints"}`;
      }),
    )
    .join("; ");
}

function describeIds(device: UsbDeviceLike) {
  return `${hex4(device.vendorId)}:${hex4(device.productId)}`;
}

function describeUsb(device: UsbDeviceLike) {
  const name = device.productName?.trim() || device.manufacturerName?.trim() || "USB label printer";
  const serial = device.serialNumber ? ` · ${device.serialNumber}` : "";
  return { name, detail: `${describeIds(device)}${serial}` };
}

export function matchesUsbDevice(device: UsbDeviceLike, target: UsbDeviceId) {
  return device.vendorId === target.vendorId && device.productId === target.productId;
}

/** Open, configure, claim and wrap a USB device that has already been granted. */
export async function connectUsbDevice(device: UsbDeviceLike): Promise<DirectPrinter> {
  assertSecureContext();

  let live = true;
  let claimed: UsbInterfaceLike | null = null;

  const release = async () => {
    if (claimed) {
      try {
        await device.releaseInterface(claimed.interfaceNumber);
      } catch (error) {
        logFailure("USB", `releaseInterface(${claimed.interfaceNumber})`, error);
      }
      claimed = null;
    }
    try {
      if (device.opened) await device.close();
    } catch (error) {
      logFailure("USB", "close()", error);
    }
  };

  try {
    if (!device.opened) {
      await step("USB", "open()", () => device.open());
    }

    if (!device.configuration) {
      const first = device.configurations[0];
      if (!first) {
        throw new DirectPrintError(
          "configuration",
          `The device reports no USB configuration (${describeIds(device)}), so there is nothing to claim.`,
        );
      }
      await step("USB", `selectConfiguration(${first.configurationValue})`, () =>
        device.selectConfiguration(first.configurationValue),
      );
    }

    const candidates = bulkOutCandidates(device);
    if (candidates.length === 0) {
      throw new DirectPrintError(
        "interface",
        `${describeIds(device)} exposes no bulk OUT endpoint, so WebUSB cannot send raw ZPL to it.`,
        {
          operation: "endpoint discovery",
          hint: `Interfaces seen: ${interfaceSummary(device)}`,
        },
      );
    }

    let target: UsbCandidate | null = null;
    let lastError: unknown = null;

    for (const candidate of candidates) {
      const ifaceNumber = candidate.iface.interfaceNumber;
      try {
        if (!candidate.iface.claimed) {
          await step("USB", `claimInterface(${ifaceNumber})`, () => device.claimInterface(ifaceNumber));
        }

        try {
          await step("USB", `selectAlternateInterface(${ifaceNumber}, ${candidate.alt.alternateSetting})`, () =>
            device.selectAlternateInterface(ifaceNumber, candidate.alt.alternateSetting),
          );
        } catch (error) {
          if (candidate.alt.alternateSetting !== 0) throw error;
          // Alternate setting 0 is normally already active; the claim above is what matters.
        }

        target = candidate;
        break;
      } catch (error) {
        lastError = error;
        // Never leave a half-claimed interface behind before trying the next one.
        try {
          if (device.opened) await device.releaseInterface(ifaceNumber);
        } catch (releaseError) {
          logFailure("USB", `releaseInterface(${ifaceNumber})`, releaseError);
        }
      }
    }

    if (!target) {
      if (lastError instanceof DirectPrintError) throw lastError;
      throw new DirectPrintError(
        "interface",
        `None of the bulk OUT interfaces on ${describeIds(device)} could be claimed.`,
        { operation: "claimInterface", hint: `Interfaces seen: ${interfaceSummary(device)}` },
      );
    }

    claimed = target.iface;
    const endpoint = target.endpoint;
    // Answers come back on the bulk IN endpoint of the same setting, when there is one.
    const inEndpoint = target.alt.endpoints.find((item) => item.direction === "in" && item.type === "bulk") ?? null;
    const info = describeUsb(device);

    try {
      device.addEventListener("disconnect", () => {
        live = false;
        claimed = null;
      });
    } catch (error) {
      logFailure("USB", "addEventListener(disconnect)", error);
    }

    const send = async (chunk: Uint8Array) => {
      const operation = `transferOut(${endpoint.endpointNumber})`;
      const result = await step("USB", operation, () => device.transferOut(endpoint.endpointNumber, chunk));
      if (result.status !== "ok") {
        throw new DirectPrintError(
          "transfer",
          `The printer returned "${result.status}" for a bulk OUT transfer on endpoint ${endpoint.endpointNumber}. Check that it is online and idle.`,
          { operation },
        );
      }
      return result.bytesWritten ?? chunk.byteLength;
    };

    return {
      id: `usb-${device.vendorId}-${device.productId}-${device.serialNumber ?? "0"}`,
      transport: "usb",
      name: info.name,
      detail: `${info.detail} · interface ${target.iface.interfaceNumber} · endpoint ${endpoint.endpointNumber}`,
      isOpen: () => live && device.opened,
      write: async (zpl, onProgress) => {
        if (!live || !device.opened) {
          throw new DirectPrintError("disconnected", "The USB printer is no longer connected.");
        }
        const bytes = encodeZpl(zpl);
        try {
          return await writeChunks(bytes, USB_CHUNK, send, onProgress);
        } catch (error) {
          const translated = translate(error, "USB", `transferOut(${endpoint.endpointNumber})`);
          if (translated.code === "disconnected") {
            live = false;
          }
          throw translated;
        }
      },
      read: inEndpoint
        ? async (query, options) => {
            if (!live || !device.opened) {
              throw new DirectPrintError("disconnected", "The USB printer is no longer connected.");
            }
            await send(encodeZpl(query));
            return readUsbAnswer(device, inEndpoint.endpointNumber, options?.timeoutMs ?? 1200);
          }
        : undefined,
      close: async () => {
        live = false;
        await release();
      },
    };
  } catch (error) {
    await release();
    throw translate(error, "USB");
  }
}

/** Show the browser's own USB chooser and return the device the user picked. */
async function chooseUsbDevice(filters: UsbFilter[]): Promise<UsbDeviceLike> {
  const usb = usbManager();
  if (!usb) {
    throw new DirectPrintError(
      "unsupported",
      "This browser has no WebUSB support. Use Chrome or Edge on desktop, or print through Web Serial.",
    );
  }
  assertSecureContext();

  // Must run inside the click's transient activation: no awaiting before this call
  // other than the caller's own granted-device lookup.
  return step("USB", "requestDevice()", () => usb.requestDevice({ filters }));
}

/**
 * Connect the preferred USB printer.
 *
 * 1. Read the devices this origin was already granted (getDevices()).
 * 2. Reuse the one matching the target VID/PID without reopening the chooser.
 * 3. Only when no granted device matches, show the chooser inside the click handler.
 *
 * The returned printer already has its configuration selected and its bulk OUT
 * interface claimed; nothing is written until write() is called.
 */
export async function connectUsbPrinter(target: UsbDeviceId = HPRT_GLORY_L): Promise<DirectPrinter> {
  const usb = usbManager();
  if (!usb) {
    throw new DirectPrintError(
      "unsupported",
      "This browser has no WebUSB support. Use Chrome or Edge on desktop, or print through Web Serial.",
    );
  }
  assertSecureContext();

  const granted = await authorizedUsbDevices();
  const match = granted.find((device) => matchesUsbDevice(device, target));

  if (match) {
    try {
      return await connectUsbDevice(match);
    } catch (error) {
      // A granted USBDevice is a live handle. After an unplug/replug it goes stale,
      // which is what NotFoundError at open() means; refresh the list once before
      // giving up. Other failures (driver, permissions) are not fixed by refreshing.
      const stale = error instanceof DirectPrintError && error.domName === "NotFoundError";
      if (!stale) throw error;

      console.warn(`[direct-print:USB] granted handle for ${hex4(target.vendorId)}:${hex4(target.productId)} is stale`);
      const fresh = (await authorizedUsbDevices()).find((device) => matchesUsbDevice(device, target));
      if (!fresh) throw error;
      return connectUsbDevice(fresh);
    }
  }

  const device = await chooseUsbDevice([{ vendorId: target.vendorId, productId: target.productId }]);
  return connectUsbDevice(device);
}

/**
 * Show the chooser with every USB device, for a printer other than the preferred one.
 * The list is unfiltered so clones and rebadged printers can be picked; a device
 * without a bulk OUT endpoint is rejected with a clear message.
 */
export async function requestUsbPrinter(): Promise<DirectPrinter> {
  const device = await chooseUsbDevice([]);
  return connectUsbDevice(device);
}

/** Devices the user already granted to this origin. They can be reconnected without the chooser. */
export async function authorizedUsbDevices(): Promise<UsbDeviceLike[]> {
  const usb = usbManager();
  if (!usb) return [];
  try {
    return await usb.getDevices();
  } catch (error) {
    logFailure("USB", "getDevices()", error);
    return [];
  }
}

export function describeUsbDevice(device: UsbDeviceLike) {
  return describeUsb(device);
}

/* ------------------------------------------------------------------ *
 * Web Serial
 * ------------------------------------------------------------------ */

function describeSerial(port: SerialPortLike, baudRate: number) {
  const info = port.getInfo?.();
  const ids = info?.usbVendorId ? `${hex4(info.usbVendorId)}:${hex4(info.usbProductId ?? 0)}` : "COM port";
  return {
    name: `Serial printer · ${baudRate.toLocaleString()} baud`,
    detail: `${ids} · 8-N-1`,
  };
}

/** Open a granted serial port with explicit printer settings and wrap it. */
export async function connectSerialPort(port: SerialPortLike, settings: SerialSettings): Promise<DirectPrinter> {
  assertSecureContext();

  let live = true;
  const alreadyOpen = port.readable !== null || port.writable !== null;

  if (!alreadyOpen) {
    await step("serial", "open()", () =>
      port.open({
        baudRate: settings.baudRate,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: settings.flowControl,
      }),
    );
  }

  const info = describeSerial(port, settings.baudRate);
  const flow = settings.flowControl === "hardware" ? "RTS/CTS" : "no flow control";

  return {
    id: `serial-${info.detail}-${settings.baudRate}`,
    transport: "serial",
    name: info.name,
    detail: `${info.detail} · ${flow}`,
    isOpen: () => live && port.writable !== null,
    write: async (zpl, onProgress) => {
      if (!live || !port.writable) {
        throw new DirectPrintError("disconnected", "The serial port is no longer open.");
      }
      const bytes = encodeZpl(zpl);
      const writer = port.writable.getWriter();
      try {
        return await writeChunks(
          bytes,
          SERIAL_CHUNK,
          async (chunk) => {
            await step("serial", "writer.ready", async () => writer.ready);
            await step("serial", "writer.write()", () => writer.write(chunk));
            return chunk.byteLength;
          },
          onProgress,
        );
      } catch (error) {
        const translated = translate(error, "serial", "writer.write()");
        if (translated.code === "disconnected") {
          live = false;
        }
        throw translated;
      } finally {
        try {
          writer.releaseLock();
        } catch (releaseError) {
          logFailure("serial", "writer.releaseLock()", releaseError);
        }
      }
    },
    read: async (query, options) => {
      if (!live || !port.readable || !port.writable) {
        throw new DirectPrintError("disconnected", "The serial port is no longer open.");
      }
      const writer = port.writable.getWriter();
      try {
        await step("serial", "writer.write()", () => writer.write(encodeZpl(query)));
      } finally {
        try {
          writer.releaseLock();
        } catch (releaseError) {
          logFailure("serial", "writer.releaseLock()", releaseError);
        }
      }
      return readSerialAnswer(port, options?.timeoutMs ?? 1200);
    },
    close: async () => {
      live = false;
      try {
        if (port.writable || port.readable) await port.close();
      } catch (error) {
        logFailure("serial", "close()", error);
      }
    },
  };
}

/** Show the browser's serial port chooser, then open the chosen port. */
export async function requestSerialPrinter(settings: SerialSettings): Promise<DirectPrinter> {
  const serial = serialManager();
  if (!serial) {
    throw new DirectPrintError(
      "unsupported",
      "This browser has no Web Serial support. Use Chrome or Edge on desktop with a USB printer instead.",
    );
  }
  assertSecureContext();

  const port = await step("serial", "requestPort()", () => serial.requestPort());
  return connectSerialPort(port, settings);
}

/** Ports the user already granted to this origin. */
export async function authorizedSerialPorts(): Promise<SerialPortLike[]> {
  const serial = serialManager();
  if (!serial) return [];
  try {
    return await serial.getPorts();
  } catch (error) {
    logFailure("serial", "getPorts()", error);
    return [];
  }
}

export function describeSerialPort(port: SerialPortLike) {
  const info = port.getInfo?.();
  if (info?.usbVendorId) return `${hex4(info.usbVendorId)}:${hex4(info.usbProductId ?? 0)}`;
  return "serial port";
}
