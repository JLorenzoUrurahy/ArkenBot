// Shows the alerts the server pushes while no page of this app is open, and brings the app to the conversation when
// one is clicked. It caches nothing and answers no requests.

self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = null;
  try {
    message = event.data ? event.data.json() : null;
  } catch {
    message = null;
  }
  const text = (value) => (typeof value === "string" ? value : "");
  // Safari withdraws a site's push permission after pushes that show nothing, so every push shows a notification.
  event.waitUntil(
    self.registration.showNotification(text(message?.title) || "ArkenBot", {
      body: text(message?.body),
      tag: text(message?.tag) || "openarkenbot",
      icon: "/app-icon-192.png",
      data: { botId: text(message?.botId), threadId: text(message?.threadId) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { botId = "", threadId = "" } = event.notification.data ?? {};
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const page = pages.find((candidate) => new URL(candidate.url).origin === self.location.origin);
      if (page) {
        await page.focus();
        page.postMessage({ type: "openarkenbot:web-push-open", botId, threadId });
        return;
      }
      const query = threadId ? `?thread=${encodeURIComponent(threadId)}${botId ? `&bot=${encodeURIComponent(botId)}` : ""}` : "";
      await self.clients.openWindow(`/${query}`);
    })(),
  );
});
