export function retryBackoffMs(attempt: number, baseMs = 350, maxMs = 5_000): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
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
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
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
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Could not create a photo preview."));
            return;
          }
          const reader = new FileReader();
          reader.onload = () =>
            typeof reader.result === "string"
              ? resolve(reader.result)
              : reject(new Error("Could not read the photo preview."));
          reader.onerror = () =>
            reject(reader.error ?? new Error("Could not read the photo preview."));
          reader.readAsDataURL(blob);
        },
        "image/jpeg",
        quality,
      );
    };
    image.onerror = () => reject(new Error("The selected image could not be decoded."));
    image.src = dataUrl;
  });
}
