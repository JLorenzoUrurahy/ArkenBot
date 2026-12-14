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
      // Each installed app registers this worker for its own address ("/" or "/message"), and a click goes back to it.
      const appPath = new URL(self.registration.scope).pathname;
      const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const page = pages.find((candidate) => {
        const url = new URL(candidate.url);
        return url.origin === self.location.origin && url.pathname.startsWith(appPath);
      });
      if (page) {
        await page.focus();
        page.postMessage({ type: "openarkenbot:web-push-open", botId, threadId });
        return;
      }
      const query = threadId ? `?thread=${encodeURIComponent(threadId)}${botId ? `&bot=${encodeURIComponent(botId)}` : ""}` : "";
      await self.clients.openWindow(`${appPath}${query}`);
    })(),
  );
});
