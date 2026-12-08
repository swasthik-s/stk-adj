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
  const grant = await authorization.json();
  if (!authorization.ok) {
    throw new Error([grant.error, grant.diagnostic].filter(Boolean).join(" — ") || "Could not authorize private upload.");
  }

  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", grant.presignedUrl);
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
  return { pathname: grant.pathname };
}
