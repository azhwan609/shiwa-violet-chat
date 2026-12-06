const PUBLIC_VAPID_KEY = import.meta.env["VITE_VAPID_PUBLIC_KEY"] as string | undefined;

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export type PushSupport = "unsupported" | "missing-vapid-key" | "ready";

export function getPushSupport(): PushSupport {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  return PUBLIC_VAPID_KEY ? "ready" : "missing-vapid-key";
}

export async function getPushSubscription(): Promise<PushSubscription | null> {
  if (getPushSupport() === "unsupported") return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** Must be called directly from a user gesture. This subscribes this browser only. */
export async function enablePushOnThisDevice(): Promise<PushSubscription> {
  if (getPushSupport() !== "ready" || !PUBLIC_VAPID_KEY) {
    throw new Error(
      "Push is unavailable: configure VITE_VAPID_PUBLIC_KEY and the push backend first.",
    );
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  return (
    existing ??
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(PUBLIC_VAPID_KEY) as BufferSource,
    })
  );
}

/** Removes the browser's local push endpoint; no server record exists yet. */
export async function disablePushOnThisDevice(): Promise<void> {
  const subscription = await getPushSubscription();
  if (subscription) await subscription.unsubscribe();
}
