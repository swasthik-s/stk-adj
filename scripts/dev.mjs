#!/usr/bin/env node
/**
 * Local-only launcher for STK-ADJ: FastAPI + Next.js in one console.
 *
 *   node scripts/dev.mjs          both services
 *   node scripts/dev.mjs api      FastAPI only
 *   node scripts/dev.mjs web      Next.js only
 *
 * This file is never executed by Vercel. Deployment uses `next build` for the
 * frontend and `backend/index.py` for the API, so nothing here can affect an
 * online deploy. It only sets up a local .venv, .env.local and dev processes.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WIN = process.platform === "win32";
const PYTHON_VERSION = "3.12";
const API_PORT = Number(process.env.API_PORT || 8000);
const WEB_PORT = Number(process.env.WEB_PORT || 3000);
const VENV_PY = path.join(ROOT, ".venv", WIN ? "Scripts/python.exe" : "bin/python");
const ENV_FILE = path.join(ROOT, ".env.local");

const arg = (process.argv[2] || "all").toLowerCase();
const MODE = ["all", "api", "web"].includes(arg) ? arg : "all";
const children = [];
let stopping = false;

const cyan = (text) => `\x1b[36m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const log = (text) => console.log(`${cyan("[dev]")} ${text}`);

function fail(text) {
  console.error(`${red("[dev]")} ${text}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
  return result.status ?? 1;
}

// npm is a .cmd shim on Windows, so it needs a shell; passing one command line
// (instead of an args array with shell: true) avoids Node's DEP0190 warning.
function runNpm(args) {
  const result = spawnSync(`npm ${args.join(" ")}`, { cwd: ROOT, stdio: "inherit", shell: true });
  return result.status ?? 1;
}

function capture(command, args) {
  return spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
}

function safeReaddir(directory) {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

function findUv() {
  const onPath = capture(WIN ? "where" : "which", ["uv"]);
  if (onPath.status === 0) {
    const candidate = String(onPath.stdout).split(/\r?\n/)[0].trim();
    if (candidate && existsSync(candidate)) return candidate;
  }
  const candidates = [path.join(os.homedir(), ".local", "bin", WIN ? "uv.exe" : "uv")];
  if (WIN && process.env.APPDATA) {
    const pipUserRoot = path.join(process.env.APPDATA, "Python");
    for (const folder of safeReaddir(pipUserRoot)) {
      candidates.push(path.join(pipUserRoot, folder, "Scripts", "uv.exe"));
    }
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function createVenv() {
  const launchers = WIN
    ? [["py", [`-${PYTHON_VERSION}`]], ["python", []]]
    : [["python3.12", []], ["python3", []]];

  for (const [command, prefix] of launchers) {
    const probe = capture(command, [...prefix, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"]);
    if (probe.status !== 0) continue;
    const version = String(probe.stdout).trim();
    if (version !== PYTHON_VERSION) {
      log(`Skipping ${command}: Python ${version} is installed, ${PYTHON_VERSION} is required.`);
      continue;
    }
    log(`Creating .venv with ${command} (Python ${version})…`);
    if (run(command, [...prefix, "-m", "venv", ".venv"]) === 0) return true;
  }

  const uv = findUv();
  if (uv) {
    log(`Creating .venv with uv (${uv})…`);
    if (run(uv, ["venv", "--python", PYTHON_VERSION, ".venv"]) === 0) return existsSync(VENV_PY);
  }
  return false;
}

function ensureBackend() {
  if (!existsSync(VENV_PY)) {
    if (!createVenv()) {
      fail(
        `No usable Python ${PYTHON_VERSION} environment.\n` +
          `       Install Python ${PYTHON_VERSION} from python.org (tick "Add python.exe to PATH"),\n` +
          "       then run this script again.",
      );
    }
  }

  const probe = capture(VENV_PY, ["-c", "import fastapi, pandas, uvicorn"]);
  if (probe.status === 0) return;

  log("Installing backend dependencies (first run needs network)…");
  const status = run(VENV_PY, [
    "-m",
    "pip",
    "install",
    "--disable-pip-version-check",
    "-r",
    path.join("backend", "requirements-dev.txt"),
  ]);
  if (status !== 0) {
    fail(
      "Dependency install failed. If pip tried to compile pandas, the interpreter is not 3.12:\n" +
        `       delete .venv, install Python ${PYTHON_VERSION}, and run this script again.`,
    );
  }
}

function ensureFrontend() {
  const node = capture("node", ["-v"]);
  if (node.status !== 0) fail("Node.js was not found. Install Node.js 20+ and reopen the terminal.");
  if (existsSync(path.join(ROOT, "node_modules", "next"))) return;
  log("Installing frontend dependencies…");
  if (runNpm(["install"]) !== 0) fail("npm install failed. See the output above.");
}

function ensureEnvFile() {
  const line = `PYTHON_API_URL=http://127.0.0.1:${API_PORT}`;
  if (!existsSync(ENV_FILE)) {
    writeFileSync(ENV_FILE, `# Local development only (gitignored)\n${line}\n`);
    log("Created .env.local pointing the frontend at the local API.");
    return;
  }
  const contents = readFileSync(ENV_FILE, "utf8");
  if (!/^\s*PYTHON_API_URL\s*=/m.test(contents)) {
    writeFileSync(ENV_FILE, `${contents.replace(/\s*$/, "")}\n${line}\n`);
    log("Added PYTHON_API_URL to .env.local.");
  }
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(700, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// True when a service on this port is the current backend (it has /api/setup).
// An old backend or another program on the port is not reused.
async function apiReady(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const response = await fetch(`http://127.0.0.1:${port}/api/setup`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (WIN) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) killTree(child);
  process.exit(code);
}

function start(name, command, args, env = {}) {
  const useShell = WIN && command === "npm";
  const child = spawn(useShell ? `npm ${args.join(" ")}` : command, useShell ? [] : args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: useShell,
    env: { ...process.env, PYTHONUNBUFFERED: "1", ...env },
  });
  children.push(child);
  child.on("exit", (code, signal) => {
    if (stopping) return;
    log(`${name} stopped (${code ?? signal}). Shutting down the other service.`);
    shutdown(code ?? 1);
  });
  child.on("error", (error) => {
    console.error(`${red("[dev]")} Could not start ${name}: ${error.message}`);
    shutdown(1);
  });
  return child;
}

function startApi(port) {
  log(`API   http://127.0.0.1:${port}/api/health`);
  start("FastAPI", VENV_PY, [
    "-m",
    "uvicorn",
    "backend.index:app",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--reload",
  ]);
}

async function main() {
  log(`STK-ADJ local dev (mode: ${MODE})`);

  if (MODE !== "web") ensureBackend();
  if (MODE !== "api") ensureFrontend();
  if (MODE !== "web") ensureEnvFile();

  if (MODE !== "api" && (await portInUse(WEB_PORT))) {
    fail(
      `Port ${WEB_PORT} is already in use — most likely the dev server you started earlier.\n` +
        "       Close that window (Ctrl+C) or run: taskkill /F /PID <pid>, then start dev.cmd again.",
    );
  }

  let apiUrl = `http://127.0.0.1:${API_PORT}`;
  if (MODE !== "web") {
    if (!(await portInUse(API_PORT))) {
      startApi(API_PORT);
    } else if (await apiReady(API_PORT)) {
      log(`API   ${apiUrl} is already running — using it.`);
    } else {
      // An old backend (or another program) holds the port. Start on a free
      // port and point the web server at it, so startup never stops here.
      const nextPort = await freePort();
      apiUrl = `http://127.0.0.1:${nextPort}`;
      log(`Port ${API_PORT} is in use by an old service. Starting the current API on port ${nextPort}.`);
      startApi(nextPort);
    }
  }

  if (MODE !== "api") {
    log(`Web   http://127.0.0.1:${WEB_PORT}/app`);
    log(`Web   API proxy target: ${apiUrl}`);
    const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
    start(
      "Next.js",
      process.execPath,
      [nextBin, "dev", "--hostname", "127.0.0.1", "--port", String(WEB_PORT)],
      { PYTHON_API_URL: apiUrl },
    );
  }

  log("Press Ctrl+C to stop both services.");
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) {
    process.on(signal, () => shutdown(0));
  }
  process.on("exit", () => {
    for (const child of children) killTree(child);
  });
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
