export async function uploadPrivateFile(
  file: File,
  onProgress?: (percentage: number) => void,
): Promise<{ pathname: string }> {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120) || "upload.bin";
  const contentType = file.type || "application/octet-stream";
  const authorization = await fetch("/blob/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: safeName, contentType, size: file.size }),
  });
  const responseText = await authorization.text();
  let grant: { pathname?: string; presignedUrl?: string; error?: string; diagnostic?: string } = {};
  try { grant = responseText ? JSON.parse(responseText) : {}; }
  catch { throw new Error(`Upload authorization returned HTTP ${authorization.status} with an invalid response.`); }
  if (!authorization.ok) {
    throw new Error([grant.error, grant.diagnostic].filter(Boolean).join(" — ") || `Could not authorize private upload (HTTP ${authorization.status}).`);
  }
  if (!grant.pathname || !grant.presignedUrl) {
    throw new Error("Upload authorization response is missing its signed URL or pathname.");
  }

  const presignedUrl = grant.presignedUrl;
  const pathname = grant.pathname;

  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", presignedUrl);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.((event.loaded / event.total) * 100);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error("Private Blob upload failed with HTTP " + request.status + "."));
      }
    };
    request.onerror = () => reject(new Error("Network error while uploading to private Blob."));
    request.onabort = () => reject(new Error("Upload was cancelled."));
    request.send(file);
  });
  return { pathname };
}
