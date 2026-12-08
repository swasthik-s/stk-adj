import { issueSignedToken, presignUrl } from "@vercel/blob";
import { NextResponse } from "next/server";

const MAX_BYTES = 50 * 1024 * 1024;
const TYPES: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".csv": ["text/csv", "application/vnd.ms-excel", "application/octet-stream"],
  ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ".xls": ["application/vnd.ms-excel"],
  ".xlsm": ["application/vnd.ms-excel.sheet.macroEnabled.12"],
  ".jpg": ["image/jpeg"], ".jpeg": ["image/jpeg"], ".png": ["image/png"],
  ".webp": ["image/webp"], ".bmp": ["image/bmp"], ".tif": ["image/tiff"],
  ".tiff": ["image/tiff"], ".gif": ["image/gif"],
};

export async function POST(request: Request) {
  try {
    const cookie = request.headers.get("cookie") || "";
    const sessionResponse = await fetch(new URL("/api/backend/auth/session", request.url), {
      headers: { cookie }, cache: "no-store",
    });
    if (!sessionResponse.ok || !(await sessionResponse.json()).authenticated) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const body = await request.json() as { filename?: string; contentType?: string; size?: number };
    const filename = (body.filename || "upload.bin").replace(/[^A-Za-z0-9._-]/g, "_").slice(-120);
    const extension = filename.slice(filename.lastIndexOf(".")).toLowerCase();
    const contentType = body.contentType || "application/octet-stream";
    const size = Number(body.size || 0);
    if (!TYPES[extension] || !TYPES[extension].includes(contentType)) {
      return NextResponse.json({ error: "File type is not allowed." }, { status: 415 });
    }
    if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) {
      return NextResponse.json({ error: "Files must be between 1 byte and 50 MB." }, { status: 413 });
    }

    const pathname = "stk-adj/uploads/" + crypto.randomUUID() + "-" + filename;
    const validUntil = Date.now() + 15 * 60 * 1000;
    const token = await issueSignedToken({
      pathname,
      operations: ["put"],
      validUntil,
      allowedContentTypes: [contentType],
      maximumSizeInBytes: MAX_BYTES,
    });
    const signed = await presignUrl(token, { pathname, operation: "put", access: "private", validUntil, allowedContentTypes: [contentType], maximumSizeInBytes: MAX_BYTES, addRandomSuffix: false, ttlDays: 1 });
    return NextResponse.json({ pathname, presignedUrl: signed.presignedUrl, validUntil });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not authorize private upload." },
      { status: 400 },
    );
  }
}
