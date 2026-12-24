// The browser runs this file by itself when a notification arrives,
// even when the dashboard is closed.

self.addEventListener("push", (event) => {
  const [title, ...lines] = (event.data?.text() || "Print Queue").split("\n");
  event.waitUntil(self.registration.showNotification(title, {
    body: lines.join("\n"),
    icon: "icon-192.png",
  }));
});

// Tapping a notification opens the dashboard, or returns to it if it is open.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const dashboard = pages.find((page) => new URL(page.url).pathname.includes("/dashboard"));
    if (dashboard) await dashboard.focus();
    else await self.clients.openWindow("dashboard.html");
  })());
});
