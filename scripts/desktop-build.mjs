#!/usr/bin/env node
/**
 * Build the desktop bundle:
 *   1. `next build` with STK_DESKTOP_BUILD=1 → .next/standalone/server.js
 *   2. copy .next/static and public into the standalone tree (Next does not)
 *   3. optionally run electron-builder to produce the installer
 *
 *   node scripts/desktop-build.mjs         build the bundle
 *   node scripts/desktop-build.mjs --pack  build and package the installer
 *
 * Development does not need this: run `npm run dev` and `npm run desktop`.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WIN = process.platform === "win32";
const STANDALONE = path.join(ROOT, ".next", "standalone");
const pack = process.argv.includes("--pack");

function run(command, args, env = {}) {
  const useShell = WIN && command === "npx";
  const child =
    command === "npm"
      ? spawnSync(`npm ${args.join(" ")}`, { cwd: ROOT, stdio: "inherit", shell: true, env: { ...process.env, ...env } })
      : spawnSync(useShell ? `${command} ${args.join(" ")}` : command, useShell ? [] : args, {
          cwd: ROOT,
          stdio: "inherit",
          shell: useShell,
          env: { ...process.env, ...env },
        });
  return child.status ?? 1;
}

console.log("[desktop] building the Next standalone bundle…");
const buildStatus = run("npm", ["run", "build"], { STK_DESKTOP_BUILD: "1" });
if (buildStatus !== 0) {
  console.error("[desktop] next build failed.");
  process.exit(buildStatus);
}

if (!existsSync(path.join(STANDALONE, "server.js"))) {
  console.error("[desktop] .next/standalone/server.js is missing. Check the build output above.");
  process.exit(1);
}

const staticSource = path.join(ROOT, ".next", "static");
const staticTarget = path.join(STANDALONE, ".next", "static");
if (existsSync(staticSource)) {
  rmSync(staticTarget, { recursive: true, force: true });
  mkdirSync(path.dirname(staticTarget), { recursive: true });
  cpSync(staticSource, staticTarget, { recursive: true });
  console.log("[desktop] copied .next/static");
}

const publicSource = path.join(ROOT, "public");
if (existsSync(publicSource)) {
  cpSync(publicSource, path.join(STANDALONE, "public"), { recursive: true });
  console.log("[desktop] copied public");
}

console.log(`[desktop] bundle ready: ${STANDALONE}`);

if (pack) {
  console.log("[desktop] packaging with electron-builder…");
  const packStatus = run("npx", ["electron-builder", "--win", "--config", "electron-builder.yml"]);
  process.exit(packStatus);
}
