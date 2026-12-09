"use strict";

/**
 * STK-ADJ desktop print engine.
 *
 * Responsibilities
 *  - Discover every Windows print queue, not one hard-coded device.
 *  - Describe each queue: transport, model, command language, DPI, width and
 *    the barcode symbologies the firmware accepts.
 *  - Persist the operator's one-time choice and notice when it goes stale
 *    (queue removed, driver changed, port moved).
 *  - Deliver ZPL as RAW bytes through a pluggable transport registry.
 *
 * Extending
 *  - New printer family  -> electron/printer-profiles.cjs (one object).
 *  - New transport       -> add an entry to `transports` below; `print()` picks
 *                           the first one whose `supports()` accepts the queue.
 *  - New capability      -> add it to `describeQueue()` and the renderer type
 *                           in lib/desktop-printers.ts.
 */

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { describeModel } = require("./printer-profiles.cjs");

const ENUMERATION_TTL_MS = 4000;
const DEFAULT_WATCH_MS = 20000;
const SCRIPT_DIR = path.join(__dirname, "print");
const RAW_SCRIPT = path.join(SCRIPT_DIR, "raw-print.ps1");

/** Win32 error codes that show up around raw printing, in operator language. */
const WIN32_MESSAGES = {
  2: "Windows could not find the spool file.",
  5: "Windows refused access to the print queue. Another job or the printer driver is holding the port.",
  6: "The printer handle became invalid. The queue was removed while printing.",
  67: "The printer name is no longer valid.",
  87: "Windows rejected the job parameters for this queue.",
  1722: "The Print Spooler service is not running (RPC server unavailable). Start it and try again.",
  1801: "Windows does not know a printer with that name.",
  3003: "The print queue is paused or offline.",
};

function log(scope, error) {
  const name = error && error.name ? error.name : "Error";
  const message = error && error.message ? error.message : String(error);
  console.error(`[print-engine:${scope}] ${name}: ${message}`);
}

function powershellPath() {
  const root = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  const full = path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return fs.existsSync(full) ? full : "powershell.exe";
}

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 30000, ...options },
      (error, stdout, stderr) => {
        if (error && error.code !== 1) {
          reject(Object.assign(error, { stdout, stderr }));
          return;
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || ""), code: error ? 1 : 0 });
      },
    );
  });
}

function sha1(value) {
  return crypto.createHash("sha1").update(value).digest("hex");
}

/** Classify a Windows printer port into a transport family. */
function portKind(port) {
  const value = String(port || "").trim();
  if (/^USB\d+/i.test(value)) return "usb";
  if (/^LPT\d+/i.test(value)) return "lpt";
  if (/^COM\d+/i.test(value)) return "serial";
  if (/^(IP_|WSD|\\\\|https?:)/i.test(value) || /\d{1,3}(\.\d{1,3}){3}/.test(value)) return "network";
  if (/PORTPROMPT|FILE:|XPS|nul/i.test(value)) return "virtual";
  return "unknown";
}

function statusLabel(status) {
  if (typeof status !== "number") return "unknown";
  // Win32_Printer.PrinterStatus
  const labels = { 1: "other", 2: "unknown", 3: "idle", 4: "printing", 5: "warmup", 6: "stopped", 7: "offline" };
  return labels[status] || "unknown";
}

const ENUMERATION_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$items = @(Get-CimInstance -ClassName Win32_Printer | Select-Object Name,DriverName,PortName,Default,WorkOffline,PrinterStatus,Shared,ShareName)",
  "if ($items.Count -eq 0) { '[]' } else { $items | ConvertTo-Json -Compress -Depth 3 }",
].join("; ");

async function enumerateNative() {
  const { stdout } = await execFileAsync(powershellPath(), [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    ENUMERATION_SCRIPT,
  ]);
  const text = stdout.trim();
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/**
 * Build the public description of a queue.
 * @param {{Name?: string, DriverName?: string, PortName?: string, Default?: boolean, WorkOffline?: boolean, PrinterStatus?: number, Shared?: boolean, ShareName?: string}} queue
 */
function describeQueue(queue) {
  const name = String(queue.Name || "").trim();
  const driver = String(queue.DriverName || "").trim();
  const port = String(queue.PortName || "").trim();
  const kind = portKind(port);
  const capabilities = describeModel(name, driver);
  const fingerprint = sha1(`${name}\u0000${driver}\u0000${port}`);
  const isOffline = Boolean(queue.WorkOffline) || queue.PrinterStatus === 7;

  const warnings = [];
  if (capabilities.language !== "zpl") {
    warnings.push(
      capabilities.language === "unknown"
        ? "Firmware language was not recognised. Raw ZPL may be ignored by this printer."
        : `This queue reports ${capabilities.language.toUpperCase()} firmware. Raw ZPL will not print until the label is converted.`,
    );
  }
  if (kind === "virtual") {
    warnings.push("This queue does not have a physical printer port (virtual or prompt-based).");
  }
  if (isOffline) warnings.push("Windows reports this queue as offline or in error.");

  return {
    id: `${name}::${port}`,
    name,
    driver,
    port,
    portKind: kind,
    isDefault: Boolean(queue.Default),
    isOffline,
    status: statusLabel(queue.PrinterStatus),
    shared: Boolean(queue.Shared),
    shareName: queue.ShareName || null,
    fingerprint,
    capabilities,
    warnings,
  };
}

/**
 * @param {{dataDir: string, tmpDir?: string}} options
 */
function createEngine(options) {
  const dataDir = options.dataDir;
  const tmpDir = options.tmpDir || os.tmpdir();
  const selectionFile = path.join(dataDir, "printer-selection.json");
  const helperDir = path.join(dataDir, "print-helpers");
  let helperScript = null;

  /**
   * PowerShell cannot run a file inside app.asar, so the script is copied to
   * the user data folder on first use and refreshed when its bytes change.
   */
  function ensureRawScript() {
    if (helperScript) return helperScript;
    const target = path.join(helperDir, "raw-print.ps1");
    const source = fs.readFileSync(RAW_SCRIPT);
    let current = null;
    try {
      current = fs.readFileSync(target);
    } catch {
      current = null;
    }
    if (!current || sha1(current) !== sha1(source)) {
      fs.mkdirSync(helperDir, { recursive: true });
      fs.writeFileSync(target, source);
    }
    helperScript = target;
    return target;
  }

  let cache = { at: 0, queues: null, raw: [] };
  let inflight = null;

  async function list({ refresh = false } = {}) {
    const now = Date.now();
    if (!refresh && cache.queues && now - cache.at < ENUMERATION_TTL_MS) return cache.queues;
    if (inflight) return inflight;

    inflight = (async () => {
      try {
        const raw = await enumerateNative();
        const byName = new Map();
        for (const queue of raw) {
          const described = describeQueue(queue);
          // A queue can appear twice (shared + local view); keep the first.
          if (!byName.has(described.id)) byName.set(described.id, described);
        }
        const queues = [...byName.values()].sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        );
        cache = { at: Date.now(), queues, raw };
        return queues;
      } catch (error) {
        log("enumerate", error);
        // Keep the previous list rather than showing an empty picker.
        if (cache.queues) return cache.queues;
        const wrapped = new Error(
          "Windows print queues could not be read. Check that the Print Spooler service is running.",
        );
        wrapped.code = "enumeration";
        wrapped.hint =
          "Open services.msc and confirm 'Print Spooler' is running, then rescan. The engine reads queues with Get-CimInstance.";
        wrapped.cause = error;
        throw wrapped;
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  }

  function readSelectionFile() {
    try {
      const text = fs.readFileSync(selectionFile, "utf8");
      const parsed = JSON.parse(text);
      return parsed && typeof parsed.printerId === "string" ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeSelectionFile(payload) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(selectionFile, JSON.stringify(payload, null, 2), "utf8");
  }

  /** Saved choice, revalidated against what Windows reports right now. */
  async function selection() {
    const saved = readSelectionFile();
    if (!saved) return { reason: "none", printer: null, saved: null };

    let queues = [];
    try {
      queues = await list();
    } catch {
      queues = cache.queues || [];
    }

    const match = queues.find((queue) => queue.id === saved.printerId);
    if (!match) return { reason: "missing", printer: null, saved };
    if (match.fingerprint !== saved.fingerprint) return { reason: "changed", printer: match, saved };
    return { reason: "ok", printer: match, saved };
  }

  async function select(printerId) {
    const queues = await list({ refresh: true });
    const queue = queues.find((entry) => entry.id === printerId);
    if (!queue) {
      const error = new Error("That print queue is no longer available.");
      error.code = "missing";
      throw error;
    }
    const payload = {
      version: 1,
      printerId: queue.id,
      fingerprint: queue.fingerprint,
      name: queue.name,
      driver: queue.driver,
      port: queue.port,
      capabilities: queue.capabilities,
      updatedAt: new Date().toISOString(),
    };
    writeSelectionFile(payload);
    return { printer: queue, saved: payload };
  }

  function clear() {
    try {
      fs.unlinkSync(selectionFile);
    } catch {
      /* already gone */
    }
    return { ok: true };
  }

  async function runRawScript(printerName, filePath, dryRun) {
    let script;
    try {
      script = ensureRawScript();
    } catch (cause) {
      const error = new Error("The bundled print helper could not be unpacked to disk.");
      error.code = "helper";
      error.hint = `Check write access to ${helperDir}.`;
      error.cause = cause;
      throw error;
    }
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Printer",
      printerName,
      "-Path",
      filePath,
    ];
    if (dryRun) args.push("-DryRun");

    const { stdout, stderr } = await execFileAsync(powershellPath(), args, { timeout: 60000 });
    const line = stdout
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .pop();
    let payload = null;
    try {
      payload = line ? JSON.parse(line) : null;
    } catch {
      payload = null;
    }
    if (!payload) {
      const error = new Error(stderr.trim() || stdout.trim() || "The print helper returned no result.");
      error.code = "helper";
      error.hint = "The bundled PowerShell print helper failed to load. Check the Electron log for the raw output.";
      throw error;
    }
    return payload;
  }

  /** Transport registry. `print()` uses the first transport that claims the queue. */
  const transports = [
    {
      id: "spooler",
      label: "Windows spooler (RAW)",
      supports: (queue) => Boolean(queue && queue.name),
      print: async (queue, bytes, options = {}) => {
        // `savePath` keeps the file the operator picked; otherwise it is a temp copy.
        const savePath = options.savePath ? String(options.savePath) : null;
        const file = savePath || path.join(tmpDir, `stk-adj-${crypto.randomUUID()}.prn`);
        if (savePath) fs.mkdirSync(path.dirname(savePath), { recursive: true });
        fs.writeFileSync(file, bytes);
        try {
          const result = await runRawScript(queue.name, file, false);
          if (!result.ok) {
            const code = Number(result.win32) || 0;
            const error = new Error(
              result.error || WIN32_MESSAGES[code] || `Windows rejected the job (Win32 ${code || "unknown"}).`,
            );
            error.code = "transfer";
            error.win32 = code;
            error.hint =
              code === 5
                ? "If the queue is idle, this is usually a driver binding problem: the queue must own its port. Try printing a Windows test page to confirm the queue works."
                : "Confirm the queue name in Devices and Printers, then rescan in this dialog.";
            throw error;
          }
          return { bytes: Number(result.bytes) || bytes.length, chunks: 1, savedTo: savePath };
        } finally {
          if (!savePath) {
            try {
              fs.unlinkSync(file);
            } catch {
              /* temp cleanup is best effort */
            }
          }
        }
      },
    },
  ];

  function pickTransport(queue) {
    const transport = transports.find((entry) => entry.supports(queue));
    if (!transport) {
      const error = new Error("No transport can reach this queue.");
      error.code = "unsupported";
      throw error;
    }
    return transport;
  }

  /**
   * Print raw bytes to a queue.
   * @param {string} printerId
   * @param {Buffer} bytes
   * @param {{savePath?: string}} [options] Keep the spool file at this path.
   */
  async function print(printerId, bytes, options = {}) {
    if (!bytes || bytes.length === 0) {
      const error = new Error("The print job is empty.");
      error.code = "empty";
      throw error;
    }
    const queues = await list({ refresh: true });
    const queue = queues.find((entry) => entry.id === printerId || entry.name === printerId);
    if (!queue) {
      const error = new Error("The selected print queue is not available.");
      error.code = "missing";
      error.hint = "Reconnect the printer, then open the printer dialog and select the queue again.";
      throw error;
    }

    const transport = pickTransport(queue);
    const started = Date.now();
    const result = await transport.print(queue, bytes, options);
    return {
      printer: queue,
      transport: transport.id,
      bytes: result.bytes,
      chunks: result.chunks,
      savedTo: result.savedTo || null,
      milliseconds: Date.now() - started,
    };
  }

  /** Confirm the queue is reachable without sending bytes. */
  async function probe(printerId) {
    const queues = await list({ refresh: true });
    const queue = queues.find((entry) => entry.id === printerId || entry.name === printerId);
    if (!queue) {
      const error = new Error("The selected print queue is not available.");
      error.code = "missing";
      throw error;
    }
    const empty = path.join(tmpDir, `stk-adj-probe-${crypto.randomUUID()}.prn`);
    fs.writeFileSync(empty, Buffer.alloc(0));
    try {
      const result = await runRawScript(queue.name, empty, true);
      return { ok: Boolean(result.ok), win32: Number(result.win32) || 0, printer: queue };
    } finally {
      try {
        fs.unlinkSync(empty);
      } catch {
        /* best effort */
      }
    }
  }

  /**
   * Poll Windows and report when the queue set or the selected queue changes,
   * so the UI only asks again when the hardware actually moved.
   */
  function watch(onChange, intervalMs = DEFAULT_WATCH_MS) {
    let previous = null;
    let stopped = false;
    let timer = null;

    const tick = async () => {
      if (stopped) return;
      try {
        const queues = await list({ refresh: true });
        const signature = queues.map((queue) => `${queue.id}|${queue.fingerprint}`).join("\n");
        if (previous !== null && signature !== previous) {
          onChange({ queues, previousSignature: previous, signature });
        }
        previous = signature;
      } catch (error) {
        log("watch", error);
      } finally {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      }
    };

    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }

  return { list, selection, select, clear, print, probe, watch, transports: transports.map((t) => t.id) };
}

module.exports = { createEngine, describeQueue, portKind };
