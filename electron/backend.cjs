"use strict";

/**
 * Local API service (FastAPI) supervisor.
 *
 * The desktop app is useless when "Service offline" is shown, so the host
 * starts the Python service itself, on a free loopback port, and stops it when
 * the app quits. The renderer keeps calling /api/* which the app protocol
 * proxies to this service.
 */

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

const DEFAULT_BASE = "http://127.0.0.1:8000";

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

// A service counts as ready only when it is the current backend. An old
// backend on the port answers /api/health but has no /api/setup, so it must
// not be reused.
async function healthy(base) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const [health, setup] = await Promise.all([
      fetch(`${base}/api/health`, { signal: controller.signal, cache: "no-store" }),
      fetch(`${base}/api/setup`, { signal: controller.signal, cache: "no-store" }),
    ]);
    return health.ok && setup.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Python runtimes to try, in order. `cwd` is where `backend.index` resolves. */
function pythonCandidates({ app, root }) {
  const win = process.platform === "win32";
  const list = [];
  const explicit = (process.env.STK_PYTHON || "").trim();
  if (explicit) list.push({ exe: explicit, cwd: root });
  if (app && app.isPackaged) {
    const resources = process.resourcesPath;
    list.push({ exe: path.join(resources, "python", win ? "python.exe" : "bin/python3"), cwd: resources });
  }
  list.push({ exe: path.join(root, ".venv", win ? "Scripts/python.exe" : "bin/python"), cwd: root });
  return list.filter((item) => item.exe && fs.existsSync(item.exe));
}

function createBackend({ app, log }) {
  let child = null;
  let base = "";
  let logFile = "";

  function root() {
    return app && app.isPackaged ? process.resourcesPath : path.join(__dirname, "..");
  }

  function stop() {
    if (!child || child.exitCode !== null) return;
    try {
      child.kill();
    } catch (error) {
      log("backend", error);
    }
    child = null;
  }

  async function start() {
    if (process.env.STK_API_OFFLINE === "1") return "";

    const configured = (process.env.STK_PYTHON_API_URL || "").trim().replace(/\/+$/, "");
    if (configured) {
      base = configured;
      return base;
    }

    if (await healthy(DEFAULT_BASE)) {
      // A service is already running (for example from `npm run dev`).
      base = DEFAULT_BASE;
      return base;
    }

    const candidate = pythonCandidates({ app, root: root() })[0];
    if (!candidate) {
      log("backend", new Error("No Python runtime found. The API service stays offline."));
      return "";
    }

    // Keep the usual port when it is free so the Next dev proxy and the app
    // agree on one address.
    const port = (await portFree(8000)) ? 8000 : await freePort();
    const directory = root();
    logFile = path.join(app.getPath("userData"), "logs", "backend.log");
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
    } catch {
      /* keep the default path */
    }

    child = spawn(
      candidate.exe,
      ["-m", "uvicorn", "backend.index:app", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"],
      {
        cwd: candidate.cwd,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: "1",
          PYTHONIOENCODING: "utf-8",
          PYTHONPATH: directory,
        },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const stream = fs.createWriteStream(logFile, { flags: "a" });
    child.stdout.pipe(stream);
    child.stderr.pipe(stream);
    child.on("exit", (code, signal) => {
      log("backend", new Error(`API service exited (${code ?? signal}). See ${logFile}`));
      child = null;
    });
    child.on("error", (error) => log("backend", error));

    const url = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (await healthy(url)) {
        base = url;
        return base;
      }
      if (child === null) return "";
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    log("backend", new Error(`API service did not answer within 45s. See ${logFile}`));
    stop();
    return "";
  }

  return {
    get base() {
      return base;
    },
    start,
    stop,
  };
}

module.exports = { createBackend, DEFAULT_BASE };
