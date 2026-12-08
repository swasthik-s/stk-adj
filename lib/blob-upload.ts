import { upload } from "@vercel/blob/client";

export async function uploadPrivateFile(
  file: File,
  onProgress?: (percentage: number) => void,
) {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120) || "upload.bin";
  return upload("stk-adj/uploads/" + crypto.randomUUID() + "-" + safeName, file, {
    access: "private",
    handleUploadUrl: "/api/blob/upload",
    multipart: file.size > 100 * 1024 * 1024,
    onUploadProgress: (event) => onProgress?.(event.percentage),
  });
}
