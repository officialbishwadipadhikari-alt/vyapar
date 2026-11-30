/* VyaparOS service worker — static shell caching only. Never caches /api/*. */
const CACHE_NAME = "vyaparos-shell-v4";
const SCOPE = self.registration ? self.registration.scope : self.location.origin + "/";
const CORE = ["", "index.html", "manifest.seller.webmanifest", "manifest.customer.webmanifest", "icon.svg"];

function isStatic(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.includes("/api/") || url.pathname.includes("/docs")) return false;
  return /\.(?:js|css|woff2?|ttf|svg|png|jpg|jpeg|webp|ico|webmanifest)$/i.test(url.pathname);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(CORE.map((p) => cache.add(new URL(p, SCOPE)).catch(() => undefined)))
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.includes("/api/")) return;

  // SPA navigations: network first, fall back to the cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(new URL("index.html", SCOPE), clone)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(new URL("index.html", SCOPE)))
    );
    return;
  }

  if (!isStatic(url)) return;

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => undefined);
          }
          return res;
        })
    )
  );
});
