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

const { createBackend } = require("./backend.cjs");
const { createEngine } = require("./print-engine.cjs");
const { autoUpdater } = require("electron-updater");

const APP_SCHEME = "stk";
const APP_ORIGIN = `${APP_SCHEME}://app`;
const DEV_URL = process.env.STK_DEV_URL || "http://127.0.0.1:3000";
// The local API service is started by the host; this is the last-resort address
// used when it could not be started.
const FALLBACK_API = "http://127.0.0.1:8000";
let apiBase = "";
let apiService = null;

function apiOrigin() {
  return apiBase || FALLBACK_API;
}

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
let splashWindow = null;
let engine = null;
let stopWatching = null;
let serverProcess = null;
let webPort = 0;

// ---------- updates (GitHub Releases, electron-builder publish config) ----------

const UPDATE_STATE = { state: "idle", version: "", percent: 0, message: "" };
let updatePromptOpen = false;

function log(scope, error) {
  const name = error && error.name ? error.name : "Error";
  const message = error && error.message ? error.message : String(error);
  console.error(`[desktop:${scope}] ${name}: ${message}`);
}

// The splash window shows a small rotating ring and the current startup step.
function setSplashStatus(text) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.webContents
    .executeJavaScript(`window.setStatus && window.setStatus(${JSON.stringify(String(text))})`)
    .catch(() => {});
}

function createSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) return;
  splashWindow = new BrowserWindow({
    width: 380,
    height: 320,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    center: true,
    show: false,
    title: "STK-ADJ",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });
  splashWindow.once("ready-to-show", () => {
    // Never show the splash over a main window that is already open.
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) return;
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.show();
  });
  splashWindow.on("closed", () => {
    splashWindow = null;
  });
  splashWindow.loadFile(path.join(__dirname, "splash.html")).catch((error) => log("splash", error));
}

function closeSplash() {
  const splash = splashWindow;
  splashWindow = null;
  if (!splash || splash.isDestroyed()) return;
  try {
    splash.hide();
  } catch {
    /* the window is already gone */
  }
  splash.destroy();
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
      PYTHON_API_URL: apiOrigin(),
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
      const origin = apiOrigin();
      const target = `${origin}${url.pathname}${url.search}`;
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
            detail: `The local API service at ${origin} is not answering. Restart STK-ADJ.`,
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

  ipcMain.handle("updates:check", () => checkForUpdates());
  ipcMain.handle("updates:state", () => ({ ok: true, state: { ...UPDATE_STATE } }));
  ipcMain.handle("updates:install", () => {
    if (UPDATE_STATE.state !== "ready") return { ok: false, detail: "No update is ready to install." };
    setImmediate(() => autoUpdater.quitAndInstall());
    return { ok: true };
  });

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

  // The A4 sheet uses the Windows print dialog, not the Chromium preview.
  ipcMain.handle(
    "window:print",
    safe(async (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (!window) throw new Error("The window is not ready.");
      await new Promise((resolve, reject) => {
        window.webContents.print(
          { silent: false, printBackground: true },
          (success, failureReason) => {
            if (success) resolve();
            else reject(new Error(failureReason || "The printer did not accept the job."));
          },
        );
      });
      return { printed: true };
    }),
  );

  stopWatching = engine.watch(({ queues, signature }) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("printers:changed", { queues, signature });
    }
  });
}

function windowStateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(windowStateFile(), "utf8"));
    if (typeof parsed.width === "number" && typeof parsed.height === "number") return parsed;
  } catch {
    /* first run */
  }
  return null;
}

function saveWindowState(window) {
  try {
    const maximized = window.isMaximized();
    const bounds = maximized ? window.getNormalBounds() : window.getBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({ ...bounds, maximized }));
  } catch (error) {
    log("window-state", error);
  }
}

function createWindow() {
  const saved = readWindowState();
  mainWindow = new BrowserWindow({
    width: saved ? saved.width : 1440,
    height: saved ? saved.height : 900,
    x: saved ? saved.x : undefined,
    y: saved ? saved.y : undefined,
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

  mainWindow.setMenuBarVisibility(false);

  // The splash must go away as soon as the workspace is on screen. Do not rely
  // on `ready-to-show` alone: it can be missed after a hidden `maximize()`, and
  // then the always-on-top splash stays over a main window that opened behind it.
  const maximizeOnShow = Boolean(saved && saved.maximized);
  let revealed = false;
  let revealTimer = null;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    if (revealTimer) clearTimeout(revealTimer);
    revealTimer = null;
    closeSplash();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // Maximize on the next tick after `show`. Calling `maximize()` at the same
    // moment as `show()` can leave the window minimized on Windows.
    if (maximizeOnShow) {
      mainWindow.once("show", () => {
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized()) mainWindow.maximize();
        }, 50);
      });
    }
    mainWindow.show();
    mainWindow.focus();
  };

  mainWindow.once("ready-to-show", reveal);
  mainWindow.on("show", closeSplash);
  // The page can load without a first paint event. Show the window shortly
  // after the content is in, and at the latest after 20 s, so the splash never
  // remains on screen.
  mainWindow.webContents.once("did-finish-load", () => {
    if (revealed) return;
    revealTimer = setTimeout(reveal, 500);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    log("window", new Error(`Failed to load ${url} (${code} ${description}).`));
    if (isMainFrame !== false) reveal();
    if (isDev) {
      dialog.showErrorBox(
        "Cannot reach the development server",
        `${DEV_URL} is not answering. Start it with "npm run dev", then reopen the app.`,
      );
    }
  });
  const safetyTimer = setTimeout(reveal, 20000);
  if (typeof safetyTimer.unref === "function") safetyTimer.unref();
  mainWindow.on("closed", () => {
    if (revealTimer) clearTimeout(revealTimer);
    clearTimeout(safetyTimer);
  });
  mainWindow.on("close", () => saveWindowState(mainWindow));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  // Keep the window on the application. External pages open in the browser.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(isDev ? DEV_URL : APP_ORIGIN)) return;
    event.preventDefault();
  });

  // A desktop window does not reload and does not expose developer tools.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (isDev) return;
    const key = String(input.key || "").toLowerCase();
    const blocked =
      key === "f12" ||
      key === "f5" ||
      (input.control && input.shift && ["i", "j", "c"].includes(key)) ||
      (input.control && key === "r");
    if (blocked) event.preventDefault();
  });

  const target = isDev ? `${DEV_URL.replace(/\/$/, "")}/app` : `${APP_ORIGIN}/app`;
  mainWindow.loadURL(target).catch((error) => log("window", error));

  mainWindow.webContents.on("did-finish-load", () => {
    console.log(`[desktop] loaded ${mainWindow.webContents.getURL()}`);
  });

  if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
}

// ---------- auto-update ----------

function sendUpdateState() {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send("updates:state", { ...UPDATE_STATE });
  }
}

function setUpdateState(patch) {
  Object.assign(UPDATE_STATE, patch);
  sendUpdateState();
}

function setupAutoUpdate() {
  if (isDev || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (message) => console.log(`[update] ${message}`),
    warn: (message) => console.warn(`[update] ${message}`),
    error: (message) => console.error(`[update] ${message}`),
  };
  autoUpdater.on("checking-for-update", () => setUpdateState({ state: "checking", message: "Checking for updates…" }));
  autoUpdater.on("update-available", (info) =>
    setUpdateState({ state: "downloading", version: info.version, percent: 0, message: "Downloading the update…" }),
  );
  autoUpdater.on("update-not-available", () =>
    setUpdateState({ state: "current", message: "You have the latest version." }),
  );
  autoUpdater.on("download-progress", (progress) =>
    setUpdateState({ percent: Math.round(progress.percent || 0), message: "Downloading the update…" }),
  );
  autoUpdater.on("update-downloaded", (info) => {
    setUpdateState({ state: "ready", version: info.version, percent: 100, message: "Update ready to install." });
    promptInstallUpdate();
  });
  autoUpdater.on("error", (error) => {
    log("update", error);
    setUpdateState({
      state: "error",
      message: "The update check failed. Try again later.",
    });
  });
  // First check shortly after the window opens, then every 4 hours.
  setTimeout(() => void checkForUpdates(), 8000);
  setInterval(() => void checkForUpdates(), 4 * 60 * 60 * 1000);
}

async function checkForUpdates() {
  if (isDev || !app.isPackaged) return { ok: false, state: { ...UPDATE_STATE } };
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true, state: { ...UPDATE_STATE } };
  } catch (error) {
    log("update", error);
    setUpdateState({ state: "error", message: "The update check failed. Try again later." });
    return { ok: false, state: { ...UPDATE_STATE } };
  }
}

function promptInstallUpdate() {
  if (updatePromptOpen) return;
  updatePromptOpen = true;
  const options = {
    type: "info",
    title: "STK-ADJ update",
    message: `Version ${UPDATE_STATE.version} is ready to install.`,
    detail: "Restart the app to use the new version. The update installs when the app closes.",
    buttons: ["Restart now", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  const done = (choice) => {
    updatePromptOpen = false;
    if (choice === 0) autoUpdater.quitAndInstall();
  };
  if (mainWindow && !mainWindow.isDestroyed()) {
    dialog.showMessageBox(mainWindow, options).then(({ response }) => done(response));
  } else {
    dialog.showMessageBox(options).then(({ response }) => done(response));
  }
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

    // Show the splash at once so the user sees each startup step.
    createSplash();
    setSplashStatus("Starting the local service…");

    // Start the local API service first: the window checks it on load and must
    // not open on a "Service offline" state.
    apiService = createBackend({ app, log });
    const backendReady = apiService.start().then((base) => {
      apiBase = base;
      console.log(`[desktop] api ${base || "offline"}`);
      setSplashStatus("Checking the database…");
    });

    try {
      if (!isDev) {
        installProtocolHandler();
        setSplashStatus("Loading the application…");
        await Promise.all([backendReady, startEmbeddedServer()]);
      } else {
        await backendReady;
        setSplashStatus("Connecting to the development server…");
      }
      setSplashStatus("Preparing the workspace…");
      registerIpc();
      setSplashStatus("Opening the workspace…");
      createWindow();
      setupAutoUpdate();
    } catch (error) {
      log("startup", error);
      closeSplash();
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
  if (apiService) apiService.stop();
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
