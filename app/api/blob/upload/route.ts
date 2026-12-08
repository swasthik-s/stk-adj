import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const cookie = request.headers.get("cookie") || "";
    const sessionResponse = await fetch(new URL("/api/backend/auth/session", request.url), {
      headers: { cookie },
      cache: "no-store",
    });
    if (!sessionResponse.ok) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    const session = await sessionResponse.json();
    if (!session.authenticated) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const body = (await request.json()) as HandleUploadBody;
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("stk-adj/uploads/") || pathname.includes("..")) {
          throw new Error("Invalid upload destination.");
        }
        return {
          allowedContentTypes: [
            "application/pdf",
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/bmp",
            "image/tiff",
            "text/csv",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel.sheet.macroEnabled.12",
          ],
          maximumSizeInBytes: 50 * 1024 * 1024,
          addRandomSuffix: true,
          tokenPayload: JSON.stringify({ app: "stk-adj", purpose: "document-processing" }),
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Upload authorization failed." },
      { status: 400 },
    );
  }
}
