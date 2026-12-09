"use strict";

/**
 * Printer capability registry.
 *
 * Every entry describes a family of label printers: the command language it
 * understands, its head resolution, maximum printable width and the barcode
 * symbologies the firmware accepts. The engine matches the Windows driver and
 * device name against each entry in order and falls back to parsing the DPI out
 * of the name, then to a conservative ZPL default (what this app emits).
 *
 * Adding support for a new family is one object in this array. Adding a new
 * capability field is one key on every entry, plus the mapper in print-engine.
 */

const ZPL_BARCODES = [
  "code128",
  "code39",
  "code93",
  "ean13",
  "ean8",
  "upca",
  "upce",
  "itf",
  "codabar",
  "qrcode",
  "datamatrix",
  "pdf417",
  "aztec",
];

const TSPL_BARCODES = [
  "code128",
  "code39",
  "ean13",
  "ean8",
  "upca",
  "itf",
  "codabar",
  "qrcode",
  "pdf417",
];

const PPLB_BARCODES = ["code128", "code39", "ean13", "ean8", "upca", "itf", "qrcode"];

/** @typedef {"zpl"|"tspl"|"epl"|"cpl"|"pplb"|"raster"|"unknown"} PrinterLanguage */

const PROFILES = [
  {
    id: "hprt-glory",
    label: "HPRT Glory",
    match: [/hprt[^a-z0-9]*glory/i, /glory[-\s]?l\b/i],
    language: "zpl",
    dpi: 203,
    maxWidthMm: 108,
    barcodes: ZPL_BARCODES,
    notes: ["HPRT Glory-L runs ZPL II at 203 dpi."],
  },
  {
    id: "hprt",
    label: "HPRT",
    match: [/hprt/i],
    language: "zpl",
    dpi: 203,
    maxWidthMm: 108,
    barcodes: ZPL_BARCODES,
  },
  {
    id: "zebra",
    label: "Zebra",
    match: [/zebra/i, /zdesigner/i, /\bzd\d{3}\b/i, /\bg[kx]\d{2}\b/i, /\bzt\d{3}\b/i, /\bzm\d{3}\b/i, /\blp\s?2\d{3}\b/i],
    language: "zpl",
    dpi: null,
    maxWidthMm: 104,
    barcodes: ZPL_BARCODES,
  },
  {
    id: "tsc",
    label: "TSC",
    match: [/\btsc\b/i, /\bttp[-\s]?\d{3}/i, /\bte[-\s]?2\d{2}\b/i, /\bmh[-\s]?2\d{2}\b/i],
    language: "tspl",
    dpi: null,
    maxWidthMm: 108,
    barcodes: TSPL_BARCODES,
    notes: ["TSC firmware uses TSPL; convert ZPL before sending."],
  },
  {
    id: "godex",
    label: "Godex",
    match: [/\bgodex\b/i, /\bg[0-9]{3}\b/i, /\bez[0-9]{3}\b/i],
    language: "epl",
    dpi: null,
    maxWidthMm: 104,
    barcodes: PPLB_BARCODES,
    notes: ["Godex firmware uses EZPL/PPLB; convert ZPL before sending."],
  },
  {
    id: "argox",
    label: "Argox",
    match: [/\bargox\b/i, /\bos[-\s]?\d{3}\b/i, /\bcp[-\s]?\d{3}\b/i],
    language: "pplb",
    dpi: null,
    maxWidthMm: 104,
    barcodes: PPLB_BARCODES,
    notes: ["Argox firmware uses PPLB; convert ZPL before sending."],
  },
  {
    id: "brother-ql",
    label: "Brother QL",
    match: [/brother.*\bql[-\s]?\d{3}/i],
    language: "raster",
    dpi: 300,
    maxWidthMm: 62,
    barcodes: [],
    notes: ["Brother QL takes raster commands, not ZPL. Raw ZPL will not print."],
  },
  {
    id: "office",
    label: "Office printer",
    match: [
      /laserjet/i,
      /officejet/i,
      /deskjet/i,
      /inkjet/i,
      /\bipp class driver\b/i,
      /microsoft print to pdf/i,
      /\bcanon\b/i,
      /\bepson\b/i,
      /brother.*\b(hl|dcp|mfc)[-\s]?\d/i,
      /\bkyocera\b/i,
      /\bricoh\b/i,
    ],
    language: "unknown",
    dpi: 600,
    maxWidthMm: 210,
    barcodes: [],
    notes: ["Page printer: it renders pages through its driver, so raw ZPL is not a valid job for it."],
  },
  {
    id: "citizen",
    label: "Citizen",
    match: [/\bcitizen\b/i, /\bcl[-\s]?s\d{3}\b/i],
    language: "zpl",
    dpi: null,
    maxWidthMm: 104,
    barcodes: ZPL_BARCODES,
  },
  {
    id: "sato",
    label: "SATO",
    match: [/\bsato\b/i, /\bct4\d{2}\b/i],
    language: "unknown",
    dpi: null,
    maxWidthMm: 104,
    barcodes: PPLB_BARCODES,
    notes: ["SATO firmware uses SBPL; ZPL is not native."],
  },
];

const DPI_PATTERN = /(?<!\d)(203|300|600)\s*dpi\b/i;

function dpiFromText(text) {
  const match = DPI_PATTERN.exec(text || "");
  if (match) return Number(match[1]);
  // "203dpi" without a space, or a trailing resolution token such as "…-300".
  const compact = /(?<!\d)(203|300|600)(?=dpi|\b)/i.exec(text || "");
  return compact ? Number(compact[1]) : null;
}

function maxWidthFor(dpi) {
  if (dpi >= 600) return 106;
  if (dpi >= 300) return 106;
  return 104;
}

function languageFromText(text) {
  const haystack = text || "";
  if (/zpl/i.test(haystack)) return "zpl";
  if (/tspl/i.test(haystack)) return "tspl";
  if (/epl/i.test(haystack)) return "epl";
  if (/cpl/i.test(haystack)) return "cpl";
  if (/ppl[ab]/i.test(haystack)) return "pplb";
  return null;
}

/**
 * Describe a printer from its Windows driver/device name.
 * @param {string} name
 * @param {string} driver
 */
function describeModel(name, driver) {
  const haystack = `${name || ""} ${driver || ""}`;
  const profile = PROFILES.find((entry) => entry.match.some((pattern) => pattern.test(haystack))) || null;

  const parsedDpi = dpiFromText(haystack);
  const dpi = parsedDpi || profile?.dpi || 203;
  const language = profile?.language || languageFromText(haystack) || "zpl";
  const maxWidthMm = profile?.maxWidthMm || maxWidthFor(dpi);

  return {
    model: profile?.label || null,
    profileId: profile?.id || null,
    language,
    dpi,
    dotsPerMillimeter: Math.round((dpi / 25.4) * 100) / 100,
    maxWidthMm,
    barcodes: profile?.barcodes?.slice() || ZPL_BARCODES,
    confidence: profile ? "model" : parsedDpi || languageFromText(haystack) ? "driver" : "assumed",
    notes: profile?.notes?.slice() || [],
  };
}

module.exports = { PROFILES, describeModel, dpiFromText, languageFromText };
