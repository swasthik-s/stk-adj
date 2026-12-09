#!/usr/bin/env node
/**
 * Print-engine CLI, for support and hardware checks outside the app.
 *
 *   node scripts/desktop-printer.mjs                 list every Windows queue
 *   node scripts/desktop-printer.mjs json            same, raw JSON
 *   node scripts/desktop-printer.mjs probe <queue>   open the queue, send nothing
 *   node scripts/desktop-printer.mjs send <file.prn> <queue>   print raw bytes
 *
 * The engine is the same module the Electron main process uses, so a queue that
 * works here works in the app.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { createEngine } = require("../electron/print-engine.cjs");

const engine = createEngine({ dataDir: path.join(os.tmpdir(), "stk-adj-engine"), tmpDir: os.tmpdir() });
const [command = "list", ...rest] = process.argv.slice(2);

function printTable(queues) {
  const rows = queues.map((queue) => ({
    queue: queue.name,
    port: queue.port,
    language: queue.capabilities.language,
    dpi: queue.capabilities.dpi,
    width: queue.capabilities.maxWidthMm,
    model: queue.capabilities.model ?? "—",
    confidence: queue.capabilities.confidence,
  }));
  console.table(rows);
  for (const queue of queues) {
    if (queue.warnings.length > 0) console.log(`! ${queue.name}: ${queue.warnings.join(" ")}`);
  }
}

try {
  if (command === "list") {
    printTable(await engine.list({ refresh: true }));
  } else if (command === "json") {
    process.stdout.write(`${JSON.stringify(await engine.list({ refresh: true }), null, 2)}\n`);
  } else if (command === "selection") {
    process.stdout.write(`${JSON.stringify(await engine.selection(), null, 2)}\n`);
  } else if (command === "probe") {
    const target = rest[0];
    if (!target) throw new Error("Usage: probe <queue name>");
    const queues = await engine.list({ refresh: true });
    const queue = queues.find((entry) => entry.name === target || entry.id === target);
    if (!queue) throw new Error(`No queue named "${target}".`);
    const result = await engine.probe(queue.id);
    console.log(result.ok ? `Queue "${queue.name}" is reachable.` : `Queue refused the handle (Win32 ${result.win32}).`);
    process.exit(result.ok ? 0 : 1);
  } else if (command === "send") {
    const [file, target] = rest;
    if (!file || !target) throw new Error("Usage: send <file.prn> <queue name>");
    const queues = await engine.list({ refresh: true });
    const queue = queues.find((entry) => entry.name === target || entry.id === target);
    if (!queue) throw new Error(`No queue named "${target}".`);
    const result = await engine.print(queue.id, readFileSync(file));
    console.log(`Sent ${result.bytes} bytes in ${result.chunks} write(s) via ${result.transport}.`);
  } else {
    throw new Error(`Unknown command "${command}".`);
  }
} catch (error) {
  console.error(`${error.name}: ${error.message}`);
  if (error.hint) console.error(error.hint);
  process.exit(1);
}
