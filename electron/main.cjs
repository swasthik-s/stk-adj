"use strict";

/**
 * STK-ADJ desktop host.
 *
 * The Next.js application is launched unmodified; only the host changes.
 *   - Packaged builds start the Next standalone server on a loopback port and
 *     serve it through the privileged `stk://app` scheme, so the renderer keeps
 *     a stable, secure origin.
 *   - Requests under /api/* are proxied to the FastAPI backend in the main
 *     process, which means the Python service is untouched and there is no CORS
 *     configuration anywhere.
 *   - Printing goes to the Windows print engine over IPC; the browser APIs are
 *     never involved.
 *
 * Development: run `npm run dev` (Next dev server) and then `npm run desktop`,
 * which loads http://127.0.0.1:3000 directly.
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, shell } = require("electron");
const fs = require("node:fs");
const netNative = require("node:net");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { createEngine } = require("./print-engine.cjs");

const APP_SCHEME = "stk";
const APP_ORIGIN = `${APP_SCHEME}://app`;
const DEV_URL = process.env.STK_DEV_URL || "http://127.0.0.1:3000";
const PYTHON_API_URL = (process.env.STK_PYTHON_API_URL || process.env.PYTHON_API_URL || "http://127.0.0.1:8000").replace(
  /\/+$/,
  "",
);

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

// STK_DESKTOP_BUNDLE=1 runs the packaged pipeline from the repo, which is how
// the embedded server + stk:// origin get exercised before packaging.
const forceBundle = process.env.STK_DESKTOP_BUNDLE === "1";
const isDev = !app.isPackaged && !forceBundle;
let mainWindow = null;
let engine = null;
let stopWatching = null;
let serverProcess = null;
let webPort = 0;

function log(scope, error) {
  const name = error && error.name ? error.name : "Error";
  const message = error && error.message ? error.message : String(error);
  console.error(`[desktop:${scope}] ${name}: ${message}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = netNative.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function standaloneDirectory() {
  if (app.isPackaged) return path.join(process.resourcesPath, "app");
  return path.join(__dirname, "..", ".next", "standalone");
}

function startEmbeddedServer() {
  return new Promise(async (resolve, reject) => {
    const directory = standaloneDirectory();
    const entry = path.join(directory, "server.js");
    if (!fs.existsSync(entry)) {
      reject(new Error(`The bundled application is incomplete: ${entry} is missing.`));
      return;
    }

    webPort = await freePort();
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      PORT: String(webPort),
      HOSTNAME: "127.0.0.1",
      PYTHON_API_URL,
      STK_DESKTOP: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    delete env.ELECTRON_ENABLE_LOGGING;

    const child = require("node:child_process").spawn(process.execPath, [entry], {
      cwd: directory,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProcess = child;

    const logDir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, "web-server.log");
    const stream = fs.createWriteStream(logFile, { flags: "a" });
    child.stdout.pipe(stream);
    child.stderr.pipe(stream);

    child.on("exit", (code, signal) => {
      log("server", new Error(`Next server exited (${code ?? signal}). See ${logFile}`));
    });
    child.on("error", (error) => log("server", error));

    const deadline = Date.now() + 45000;
    const poll = async () => {
      if (child.exitCode !== null) {
        reject(new Error(`The bundled web server stopped during startup. Log: ${logFile}`));
        return;
      }
      try {
        const response = await fetch(`http://127.0.0.1:${webPort}/`, { method: "HEAD" });
        if (response.status < 500) {
          resolve({ port: webPort, logFile });
          return;
        }
      } catch {
        /* not listening yet */
      }
      if (Date.now() > deadline) {
        reject(new Error(`The bundled web server did not answer within 45s. Log: ${logFile}`));
        return;
      }
      setTimeout(poll, 250);
    };
    setTimeout(poll, 200);
  });
}

function installProtocolHandler() {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");

    if (isApi) {
      const target = `${PYTHON_API_URL}${url.pathname}${url.search}`;
      const headers = new Headers(request.headers);
      headers.delete("host");
      headers.delete("origin");
      headers.delete("referer");
      try {
        const hasBody = request.method !== "GET" && request.method !== "HEAD";
        return await net.fetch(target, {
          method: request.method,
          headers,
          body: hasBody ? Buffer.from(await request.arrayBuffer()) : undefined,
          redirect: "manual",
        });
      } catch (error) {
        log("api-proxy", error);
        return new Response(
          JSON.stringify({
            detail: `The Python API at ${PYTHON_API_URL} is unreachable. Start the backend and try again.`,
          }),
          { status: 502, headers: { "content-type": "application/json" } },
        );
      }
    }

    if (!webPort) {
      return new Response("The bundled web server is not running.", { status: 503 });
    }

    const headers = new Headers(request.headers);
    // `origin: stk://app` and the `sec-fetch-*` hints make net.fetch fail with
    // ERR_FAILED / ERR_INVALID_ARGUMENT. The bundled server does not need them.
    headers.delete("host");
    headers.delete("origin");
    headers.delete("referer");
    for (const name of [...headers.keys()]) {
      if (name.startsWith("sec-fetch-")) headers.delete(name);
    }
    try {
      const hasBody = request.method !== "GET" && request.method !== "HEAD";
      const response = await net.fetch(`http://127.0.0.1:${webPort}${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        body: hasBody ? Buffer.from(await request.arrayBuffer()) : undefined,
        redirect: "manual",
      });
      // Web fonts are CORS requests. Without this header Chromium drops the
      // response and the page falls back to a system font.
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set("Access-Control-Allow-Origin", APP_ORIGIN);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    } catch (error) {
      log("web-proxy", new Error(`${request.method} ${url.pathname}${url.search} — ${error && error.message ? error.message : error}`));
      return new Response("The application could not be served.", { status: 502 });
    }
  });
}

function cancelledError() {
  const error = new Error("The print job was cancelled.");
  error.code = "cancelled";
  return error;
}

function safe(handler) {
  return async (...args) => {
    try {
      return { ok: true, value: await handler(...args) };
    } catch (error) {
      log("ipc", error);
      return {
        ok: false,
        code: error && error.code ? String(error.code) : "error",
        message: error && error.message ? error.message : "The print engine failed.",
        hint: error && error.hint ? error.hint : undefined,
        win32: error && error.win32 ? Number(error.win32) : undefined,
      };
    }
  };
}

function registerIpc() {
  const dataDir = app.getPath("userData");
  engine = createEngine({ dataDir, tmpDir: app.getPath("temp") });

  ipcMain.handle(
    "printers:list",
    safe(async (_event, options) => engine.list({ refresh: Boolean(options && options.refresh) })),
  );
  ipcMain.handle(
    "printers:selection",
    safe(async () => engine.selection()),
  );
  ipcMain.handle(
    "printers:select",
    safe(async (_event, printerId) => engine.select(String(printerId))),
  );
  ipcMain.handle(
    "printers:clear",
    safe(async () => engine.clear()),
  );
  ipcMain.handle(
    "printers:probe",
    safe(async (_event, printerId) => engine.probe(String(printerId))),
  );
  ipcMain.handle(
    "printers:print",
    safe(async (event, printerId, base64, options) => {
      const bytes = Buffer.from(String(base64 || ""), "base64");
      const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow || undefined;
      const ask = !options || options.prompt !== false;
      let savePath = null;

      if (ask) {
        const choice = await dialog.showMessageBox(parent, {
          type: "question",
          title: "Print label",
          message: "Save the print job as a .prn file?",
          detail:
            "The .prn file holds the exact data the printer gets, so you can print it again later without this app.",
          buttons: ["Save .prn and print", "Print only", "Cancel"],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        });
        if (choice.response === 2) throw cancelledError();
        if (choice.response === 0) {
          const stamp = new Date()
            .toISOString()
            .replace(/[:T]/g, "-")
            .slice(0, 19);
          const picked = await dialog.showSaveDialog(parent, {
            title: "Save the .prn file",
            defaultPath: path.join(app.getPath("documents"), `stk-adj-${stamp}.prn`),
            filters: [{ name: "Print file", extensions: ["prn"] }],
          });
          if (picked.canceled || !picked.filePath) throw cancelledError();
          savePath = picked.filePath;
        }
      }

      const result = await engine.print(String(printerId), bytes, { savePath });
      return {
        bytes: result.bytes,
        chunks: result.chunks,
        milliseconds: result.milliseconds,
        transport: result.transport,
        printer: result.printer,
        savedTo: result.savedTo,
      };
    }),
  );

  stopWatching = engine.watch(({ queues, signature }) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("printers:changed", { queues, signature });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: "STK-ADJ",
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  const target = isDev ? DEV_URL : `${APP_ORIGIN}/`;
  mainWindow.loadURL(target).catch((error) => log("window", error));

  mainWindow.webContents.on("did-finish-load", () => {
    console.log(`[desktop] loaded ${mainWindow.webContents.getURL()}`);
  });

  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
    log("window", new Error(`Failed to load ${url} (${code} ${description}).`));
    if (isDev) {
      dialog.showErrorBox(
        "Cannot reach the development server",
        `${DEV_URL} is not answering. Start it with "npm run dev", then reopen the app.`,
      );
    }
  });

  if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.stkadj.desktop");
    if (!isDev) Menu.setApplicationMenu(null);

    try {
      if (!isDev) {
        installProtocolHandler();
        await startEmbeddedServer();
      }
      registerIpc();
      createWindow();
    } catch (error) {
      log("startup", error);
      dialog.showErrorBox("STK-ADJ could not start", error && error.message ? error.message : String(error));
      app.quit();
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  if (stopWatching) stopWatching();
  if (serverProcess && serverProcess.exitCode === null) {
    try {
      serverProcess.kill();
    } catch (error) {
      log("server", error);
    }
  }
});

// Keep the file:// helper referenced so a future static-export mode has it.
void pathToFileURL;
