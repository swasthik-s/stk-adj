import { DirectPrintError } from "@/lib/direct-print";
import type { DirectPrinter } from "@/lib/direct-print";

/**
 * Ask the printer for the loaded label size.
 *
 * Two ZPL sources, in order of preference:
 *   1. SGD getvar — `head.resolution.in_dpi`, `ezpl.print_width`, `zpl.label_length`.
 *   2. `~HS` host status, which returns the label length in dots on every
 *      ZPL-compatible printer after a media calibration.
 *
 * The printer answers in dots, so the print head resolution is needed as well.
 * A printer that cannot answer, or that reports 600 dpi, is reported as an
 * error instead of being guessed at.
 */

export type PrinterMedia = {
  /** Print width in dots, as the printer reports it. */
  widthDots: number;
  /** Label length in dots, as the printer reports it. */
  labelDots: number;
  widthIn: number;
  heightIn: number;
  dpi: 203 | 300;
  /** Where the numbers came from, for the message the operator sees. */
  source: "sgd" | "status";
};

const QUERY_WIDTH = '! U1 getvar "ezpl.print_width"\r\n';
const QUERY_LENGTH = '! U1 getvar "zpl.label_length"\r\n';
const QUERY_DPI = '! U1 getvar "head.resolution.in_dpi"\r\n';

function printable(reply: string) {
  return reply.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ");
}

/** Last number in a getvar answer, quoted (`"812"`) or bare (`812`). */
export function numericAnswer(reply: string): number | null {
  const quoted = [...reply.matchAll(/"([^"]*)"/g)]
    .map((match) => match[1].trim())
    .filter((value) => /^\d+$/.test(value));
  const pool = quoted.length > 0 ? quoted : printable(reply).split(/\s+/).filter((value) => /^\d+$/.test(value));
  const last = pool.at(-1);
  return last ? Number(last) : null;
}

/** Label length in dots from the first `~HS` string: STX aaa,b,c,dddd,... ETX. */
export function statusLabelLength(reply: string): number | null {
  const block = reply.match(/\x02([^\x03]*)\x03/);
  const body = block ? block[1] : reply;
  const fields = body.split(",");
  const value = Number((fields[3] ?? "").trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Resolution from a `~HI` answer such as "V50.15Z, 203 dpi". */
export function identificationDpi(reply: string): number | null {
  const match = printable(reply).match(/(\d{3})\s*dpi/i);
  return match ? Number(match[1]) : null;
}

function toInches(dots: number, dpi: number) {
  return Math.round((dots / dpi) * 100) / 100;
}

export async function readPrinterMedia(printer: DirectPrinter): Promise<PrinterMedia> {
  if (!printer.read) {
    throw new DirectPrintError(
      "interface",
      "This connection cannot read answers from the printer. Connect the printer by USB or serial, or set the label size by hand.",
    );
  }
  if (!printer.isOpen()) {
    throw new DirectPrintError("disconnected", "The printer is no longer connected.");
  }

  const ask = (query: string) => printer.read!(query, { timeoutMs: 1200 });

  let dpi = numericAnswer(await ask(QUERY_DPI)) ?? 0;
  if (dpi === 0) dpi = identificationDpi(await ask("~HI\r\n")) ?? 0;
  if (dpi !== 203 && dpi !== 300) {
    throw new DirectPrintError(
      "configuration",
      dpi === 0
        ? "The printer did not report its resolution, so the size cannot be worked out. Set the label size by hand."
        : `This printer reports ${dpi} dpi. The app supports 203 and 300 dpi, so set the label size by hand.`,
    );
  }

  const widthDots = numericAnswer(await ask(QUERY_WIDTH));
  let labelDots = numericAnswer(await ask(QUERY_LENGTH));
  let source: PrinterMedia["source"] = "sgd";
  if (!labelDots) {
    labelDots = statusLabelLength(await ask("~HS\r\n"));
    source = "status";
  }

  if (!widthDots || widthDots < 16) {
    throw new DirectPrintError(
      "configuration",
      "The printer did not report a print width. Set the label width by hand.",
    );
  }
  if (!labelDots || labelDots < 16) {
    throw new DirectPrintError(
      "configuration",
      "The printer did not report a label length. Run a media calibration on the printer, then try again.",
    );
  }

  const resolution: 203 | 300 = dpi === 300 ? 300 : 203;
  const widthIn = toInches(widthDots, resolution);
  const heightIn = toInches(labelDots, resolution);
  if (widthIn < 0.4 || widthIn > 12 || heightIn < 0.2 || heightIn > 40) {
    throw new DirectPrintError(
      "configuration",
      `The printer reports ${widthIn} × ${heightIn} in, which is outside the range this app prints. Set the label size by hand.`,
    );
  }

  return { widthDots, labelDots, widthIn, heightIn, dpi: resolution, source };
}
