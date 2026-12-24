// Offline support. All files are stored together on install; an update replaces them together, so versions never mix.
const CACHE = "emulution-__VERSION__", FILES = [/*FILES*/];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("emulution-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;
  const page = e.request.mode === "navigate";
  // The page itself is fetched fresh when online (so updates arrive); hashed files come from the cache.
  e.respondWith(page
    ? fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put("./", copy)); } return r; }).catch(() => caches.match("./"))
    : caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })));
});
