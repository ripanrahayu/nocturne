/* Nocturne service worker — cache the app shell, never the API calls. */
const CACHE = "nocturne-v32";
/** Bump CACHE whenever the shell changes so clients drop the old copy. */
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never touch provider traffic — different origin, and it must stay live.
  if (url.origin !== self.location.origin) return;

  // Never touch this app's own API either. Its answers are per-account —
  // /api/river-models doubles as the provider lock — and the cache key is
  // the URL alone, headers ignored: a 200 one account earned would be
  // replayed to every later account on this browser, and a later refusal
  // (not ok) would never replace it. v31 shipped without this line and
  // served a stale "allowed" long after the server started refusing.
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: network first, fall back to the cached shell offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html").then((r) => r ?? Response.error())),
    );
    return;
  }

  // Assets: cache first, refresh in the background.
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit ?? network;
    }),
  );
});
