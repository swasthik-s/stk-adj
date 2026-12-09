"use client";

import { ApiError, sendForm } from "@/lib/api";

type FieldValue = string | number | boolean;

/**
 * Local-first upload helpers.
 *
 * The browser already holds the user's file on this machine, so every call
 * sends the bytes straight to the API with the request. Nothing is parked in
 * cloud object storage, and no upload token is needed.
 */

export function fileForm(file: File, fields: Record<string, FieldValue> = {}, field = "file"): FormData {
  const form = new FormData();
  form.append(field, file, file.name);
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  return form;
}

export function sendFileJson<T>(
  url: string,
  file: File,
  fields: Record<string, FieldValue> = {},
  field = "file",
): Promise<T> {
  return sendForm<T>(url, fileForm(file, fields, field));
}

export type UploadResult = { blob: Blob; headers: Headers };

export function uploadWithProgress(
  url: string,
  form: FormData,
  onProgress?: (percentage: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.responseType = "blob";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.((event.loaded / event.total) * 100);
    };
    request.onload = () => {
      const payload = request.response as Blob | null;
      if (request.status >= 200 && request.status < 300) {
        onProgress?.(100);
        resolve({ blob: payload ?? new Blob(), headers: parseHeaders(request.getAllResponseHeaders()) });
        return;
      }
      void describeFailure(payload, request.status).then(reject);
    };
    request.onerror = () => reject(new ApiError("The network connection failed while sending the file.", 0));
    request.onabort = () => reject(new ApiError("The upload was cancelled.", 0));
    request.send(form);
  });
}

function parseHeaders(raw: string): Headers {
  const headers = new Headers();
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const index = line.indexOf(":");
    if (index > 0) headers.append(line.slice(0, index).trim(), line.slice(index + 1).trim());
  }
  return headers;
}

async function describeFailure(payload: Blob | null, status: number): Promise<ApiError> {
  const text = payload ? await payload.text().catch(() => "") : "";
  let message = "";
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown };
    const detail = parsed.detail ?? parsed.error;
    if (typeof detail === "string") message = detail;
    else if (detail) message = JSON.stringify(detail);
  } catch {
    message = text.slice(0, 500);
  }
  return new ApiError(message.trim() || `The request failed (HTTP ${status}).`, status);
}

/** The API fills saved templates from a base64 workbook, so send the local copy. */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}
