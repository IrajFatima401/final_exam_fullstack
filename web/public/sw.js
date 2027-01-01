/**
 * Postmark Service Worker (Part B — The Ferry Exercise)
 * Caches application shell assets (HTML, JS, CSS) so an offline browser reload
 * boots the React console cleanly and hydrates the last opened hearing + annotations from IndexedDB.
 * Never caches bearer tokens or authenticated mutation responses.
 */
const CACHE_NAME = "postmark-shell-v1";
const SHELL_ROUTES = [
  "/",
  "/editor",
  "/desk",
  "/register",
  "/laboratory",
  "/margins",
  "/journal",
  "/split-docket",
  "/appeal",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(["/"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never intercept SSE streams or authenticated API calls in SW cache (IndexedDB handles structured hearing data)
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/login") ||
    url.pathname.startsWith("/auth/") ||
    url.pathname.startsWith("/metrics") ||
    url.pathname.startsWith("/health")
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate" || SHELL_ROUTES.includes(url.pathname)) {
          const shell = await caches.match("/");
          if (shell) return shell;
        }
        throw new Error("Offline and asset not in cache");
      }),
  );
});
