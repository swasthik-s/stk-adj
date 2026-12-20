const DEFAULT_ERROR = "The request could not be completed.";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Add the signed-in session token to every API call when one is stored. */
function withAuth(init?: RequestInit): RequestInit | undefined {
  if (typeof window === "undefined") return init;
  let token: string | null = null;
  try {
    token = window.localStorage.getItem("stox.erp.token");
  } catch {
    token = null;
  }
  if (!token) return init;
  const headers = new Headers(init?.headers);
  if (!headers.has("x-stox-token")) headers.set("x-stox-token", token);
  return { ...init, headers };
}

async function readError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text) return `${DEFAULT_ERROR} (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; error?: unknown };
    const detail = parsed.detail ?? parsed.error;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail) return JSON.stringify(detail);
  } catch {
    return text.slice(0, 500);
  }
  return `${DEFAULT_ERROR} (HTTP ${response.status})`;
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, withAuth(init));
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError("The server returned an invalid JSON response.", response.status);
  }
}

export function getJson<T>(url: string): Promise<T> {
  return apiJson<T>(url, { cache: "no-store" });
}

export function sendJson<T>(url: string, body: unknown, method: "POST" | "PUT" | "DELETE" = "POST"): Promise<T> {
  return apiJson<T>(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(body ?? {}),
  });
}

export function sendForm<T>(url: string, form: FormData, method: "POST" | "PUT" = "POST"): Promise<T> {
  return apiJson<T>(url, { method, body: form });
}

export async function downloadBlob(url: string, init?: RequestInit): Promise<{ blob: Blob; headers: Headers }> {
  const response = await fetch(url, withAuth(init));
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  return { blob: await response.blob(), headers: response.headers };
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

export function formatNumber(value: unknown, digits = 0): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function formatCurrency(value: unknown, digits = 2): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `AED ${number.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;
}

export function formatBytes(bytes: unknown): string {
  const number = Number(bytes);
  if (!Number.isFinite(number) || number <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(number) / Math.log(1024)), units.length - 1);
  return `${(number / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}
