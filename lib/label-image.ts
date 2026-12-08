import { elementId } from "@/lib/zpl";
import type { ImageElement, ImageRaster } from "@/lib/zpl";

/** Keep the draft (and localStorage) small: the source only needs enough pixels for the raster. */
const MAX_SOURCE_PX = 1200;
const MIN_IMAGE_DOTS = 8;
const MAX_IMAGE_DOTS = 2400;

function clampDots(value: number) {
  return Math.min(MAX_IMAGE_DOTS, Math.max(MIN_IMAGE_DOTS, Math.round(value)));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That image could not be decoded"));
    image.src = src;
  });
}

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That file could not be read"));
    reader.readAsDataURL(file);
  });
}

/** Read an uploaded file, downscale it, and return a data URL the editor can keep. */
export async function prepareImageFile(file: File) {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (PNG, JPG, GIF, WebP or SVG)");

  const raw = await readFile(file);
  const image = await loadImage(raw);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  const scale = Math.min(1, MAX_SOURCE_PX / Math.max(naturalWidth || 1, naturalHeight || 1));

  let src = raw;
  if (scale < 1) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      src = canvas.toDataURL("image/png");
    }
  }

  return {
    src,
    name: file.name.replace(/\.[^.]+$/, "") || "Image",
    width: naturalWidth || 1,
    height: naturalHeight || 1,
  };
}

/**
 * Render the source image at label dot size, threshold it to 1 bit and build the
 * ^GF hex payload plus a pixel-accurate preview of what the printer will burn.
 */
export async function rasterizeImage(
  src: string,
  widthDots: number,
  heightDots: number,
  threshold = 160,
): Promise<ImageRaster> {
  const width = clampDots(widthDots);
  const height = clampDots(heightDots);
  const cutoff = clamp(Math.round(threshold), 0, 255);
  const image = await loadImage(src);

  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const context = source.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not rasterise the image");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);

  const pixels = context.getImageData(0, 0, width, height).data;
  const bytesPerRow = Math.ceil(width / 8);
  const bytes = new Uint8Array(bytesPerRow * height);

  const preview = document.createElement("canvas");
  preview.width = width;
  preview.height = height;
  const previewContext = preview.getContext("2d");
  if (!previewContext) throw new Error("This browser could not rasterise the image");
  const previewData = previewContext.createImageData(width, height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const alpha = pixels[index + 3];
      const luma = 0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2];
      const black = alpha > 64 && luma < cutoff;
      if (black) bytes[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      const value = black ? 0 : 255;
      previewData.data[index] = value;
      previewData.data[index + 1] = value;
      previewData.data[index + 2] = value;
      previewData.data[index + 3] = 255;
    }
  }

  previewContext.putImageData(previewData, 0, 0);

  const chunks: string[] = [];
  for (const byte of bytes) chunks.push(byte.toString(16).toUpperCase().padStart(2, "0"));

  return { width, height, hex: chunks.join(""), preview: preview.toDataURL("image/png") };
}

/** Build a placed image element sized to the label, preserving the source aspect ratio. */
export async function imageElementFromFile(
  file: File,
  options: { x?: number; y?: number; maxWidth: number; maxHeight: number },
): Promise<ImageElement> {
  const source = await prepareImageFile(file);
  const ratio = source.width / Math.max(1, source.height);
  const maxWidth = Math.max(MIN_IMAGE_DOTS, Math.round(options.maxWidth));
  const maxHeight = Math.max(MIN_IMAGE_DOTS, Math.round(options.maxHeight));

  let width = Math.min(maxWidth, source.width);
  let height = Math.round(width / Math.max(0.01, ratio));
  if (height > maxHeight) {
    height = maxHeight;
    width = Math.round(height * ratio);
  }
  width = clampDots(Math.min(width, maxWidth));
  height = clampDots(Math.min(height, maxHeight));

  const bitmap = await rasterizeImage(source.src, width, height);
  const x = options.x == null ? Math.round((maxWidth - width) / 2) : clamp(Math.round(options.x), 0, maxWidth - width);
  const y = options.y == null ? Math.round((maxHeight - height) / 2) : clamp(Math.round(options.y), 0, maxHeight - height);

  return {
    id: elementId("image"),
    type: "image",
    name: source.name,
    src: source.src,
    width,
    height,
    threshold: 160,
    bitmap,
    x,
    y,
  };
}

/** Rebuild rasters that no longer match their element's dot size (after a size or dpi change). */
export async function refreshImageRasters(elements: ImageElement[]) {
  return Promise.all(
    elements.map(async (element) => {
      if (element.bitmap?.width === Math.round(element.width) && element.bitmap?.height === Math.round(element.height)) {
        return element;
      }
      try {
        return { ...element, bitmap: await rasterizeImage(element.src, element.width, element.height, element.threshold) };
      } catch {
        return element;
      }
    }),
  );
}
