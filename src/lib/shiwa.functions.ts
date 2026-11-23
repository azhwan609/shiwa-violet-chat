export function retryBackoffMs(attempt: number, baseMs = 350, maxMs = 5_000): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
}

export async function requestShiwaAi<T>(
  payload: Record<string, unknown>,
  accessToken: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/shiwa/ai", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? `AI Friend request failed (${response.status}).`);
  }
  return (await response.json()) as T;
}

export async function requestDeviceAi<T>(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/shiwa/ai", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, secret: getDeviceRelaySecret() }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? `AI Friend request failed (${response.status}).`);
  }
  return (await response.json()) as T;
}

export async function requestShiwaRelay<T>(
  accessToken: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/shiwa/relay", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? `HTTP relay failed (${response.status}).`);
  }
  return (await response.json()) as T;
}

/** Create a small JPEG preview in the browser without changing the original upload. */
export function createPhotoThumbnail(dataUrl: string, maxEdge = 320, quality = 0.46) {
  return new Promise<string>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) {
        reject(new Error("Photo preview is not supported in this browser."));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("Could not create a photo preview."));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the photo preview."));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read the photo preview."));
        reader.readAsDataURL(blob);
      }, "image/jpeg", quality);
    };
    image.onerror = () => reject(new Error("The selected image could not be decoded."));
    image.src = dataUrl;
  });
}

const DEVICE_SECRET_KEY = "shiwa.device_secret.v1";

/** Private per-device secret proving identity to the device relay; never shared in invites. */
export function getDeviceRelaySecret(): string {
  try {
    const stored = localStorage.getItem(DEVICE_SECRET_KEY);
    if (stored && /^[a-f0-9]{64}$/.test(stored)) return stored;
  } catch {
    // Fall through to an in-memory secret.
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const generated = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(DEVICE_SECRET_KEY, generated);
  } catch {
    // The secret lasts only for this page when storage is unavailable.
  }
  return generated;
}

export type DeviceRelayRow = {
  id: string;
  room_id: string;
  sender_device: string;
  client_id: string;
  kind: string;
  body: string | null;
  media_path: string | null;
  media_url: string | null;
  file_name: string | null;
  duration_ms?: number | null;
  created_at: string;
  expires_at: string | null;
  seen_at: string | null;
};

export class DeviceRelayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Retry transient transport/server errors with the same idempotency key. A retry reuses
 * the per-device credential and JSON payload, so image/message sends remain deduplicated.
 */
export async function requestDeviceRelay<T>(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const body = JSON.stringify({ ...payload, secret: getDeviceRelaySecret() });
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");
    try {
      const response = await fetch("/api/shiwa/device-relay", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body,
        ...(signal ? { signal } : {}),
      });
      if (response.ok) return (await response.json()) as T;
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      const message = result?.error ?? `Secure relay failed (${response.status}).`;
      if (attempt === 2 || (response.status < 500 && response.status !== 429)) {
        throw new DeviceRelayError(message, response.status);
      }
      lastError = new DeviceRelayError(message, response.status);
    } catch (error) {
      if (error instanceof DeviceRelayError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      lastError = error;
      if (attempt === 2) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, retryBackoffMs(attempt, 400, 2_000)));
  }
  throw lastError instanceof Error ? lastError : new Error("Secure relay request failed.");
}

/** Read a blob: or data: URL into a base64 data URL for the HTTPS relay. */
export async function urlToDataUrl(url: string): Promise<{ dataUrl: string; size: number; type: string }> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not read the selected media (${response.status}).`);
  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Unreadable file."));
    reader.onerror = () => reject(reader.error ?? new Error("Unreadable file."));
    reader.readAsDataURL(blob);
  });
  return { dataUrl, size: blob.size, type: blob.type };
}

/** Largest file the relay accepts (base64 adds ~33% on top of this). */
export const RELAY_MAX_FILE_BYTES = 5_400_000;
