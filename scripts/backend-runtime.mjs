#!/usr/bin/env node
/**
 * Build the portable Python runtime that the desktop app ships.
 *
 *   node scripts/backend-runtime.mjs
 *
 * Downloads a relocatable CPython (python-build-standalone) into `python-runtime/`
 * and installs the backend requirements there. electron-builder copies the folder
 * to `resources/python`, and the app starts the API service with it, so the
 * installed app never shows "Service offline" and the user needs no Python.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TARGET = path.join(ROOT, "python-runtime");
const PYTHON = path.join(TARGET, process.platform === "win32" ? "python.exe" : "bin/python3");
const CACHE = path.join(ROOT, ".cache", "python-runtime");

const PY_VERSION = "3.11.18";
const RELEASE = "20261208";
const PLATFORM =
  process.platform === "win32"
    ? "x86_64-pc-windows-msvc"
    : process.platform === "darwin"
      ? process.arch === "arm64"
        ? "aarch64-apple-darwin"
        : "x86_64-apple-darwin"
      : "x86_64-unknown-linux-gnu";
const ARCHIVE = `cpython-${PY_VERSION}+${RELEASE}-${PLATFORM}-install_only.tar.gz`;
const URL = `https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}/${encodeURIComponent(ARCHIVE)}`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
  if (result.status !== 0) {
    console.error(`[runtime] ${command} ${args.join(" ")} failed.`);
    process.exit(result.status ?? 1);
  }
}

if (existsSync(PYTHON)) {
  const probe = spawnSync(PYTHON, ["-c", "import fastapi, pandas, uvicorn"], { cwd: ROOT });
  if (probe.status === 0) {
    console.log("[runtime] python-runtime is ready.");
    process.exit(0);
  }
  console.log("[runtime] python-runtime is incomplete; rebuilding it.");
  rmSync(TARGET, { recursive: true, force: true });
}

mkdirSync(CACHE, { recursive: true });
const archive = path.join(CACHE, ARCHIVE);
if (!existsSync(archive)) {
  console.log(`[runtime] downloading ${ARCHIVE}`);
  run("curl", ["-L", "--fail", "-o", archive, URL]);
}

console.log("[runtime] extracting…");
mkdirSync(TARGET, { recursive: true });
run("tar", ["-xzf", archive, "-C", TARGET, "--strip-components=1"]);

console.log("[runtime] installing backend dependencies…");
run(PYTHON, [
  "-m",
  "pip",
  "install",
  "--disable-pip-version-check",
  "--no-warn-script-location",
  "-r",
  path.join("backend", "requirements.txt"),
  "uvicorn[standard]>=0.32",
]);

console.log(`[runtime] ready: ${TARGET}`);
