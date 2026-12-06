self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() ?? "" };
  }

  const title = typeof payload.title === "string" ? payload.title.slice(0, 100) : "SHIWA";
  const body =
    typeof payload.body === "string" ? payload.body.slice(0, 240) : "You have a new notification.";
  const target = typeof payload.url === "string" ? payload.url : "/";
  let url = "/";
  try {
    const parsed = new URL(target, self.location.origin);
    if (parsed.origin === self.location.origin)
      url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    // Keep the safe default route for malformed notification targets.
  }
  const tag = typeof payload.tag === "string" ? payload.tag.slice(0, 120) : undefined;
  const options = {
    body,
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    data: { url },
    ...(tag ? { tag } : {}),
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url;
  let destination = new URL("/", self.location.origin);
  if (typeof target === "string") {
    try {
      const parsed = new URL(target, self.location.origin);
      if (parsed.origin === self.location.origin) destination = parsed;
    } catch {
      // Keep the safe default route.
    }
  }

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        if ("navigate" in client && client.url !== destination.href) {
          await client.navigate(destination.href);
        }
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(destination.href);
    })(),
  );
});
