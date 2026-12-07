/* Service worker — cache do shell e dos dados para uso offline.
   Ao publicar uma nova versão, atualize VERSION junto com <meta name="asset-v">. */
const VERSION = "20261207b";
const SHELL = `cst-shell-${VERSION}`;
const DATA = `cst-data-${VERSION}`;

/* Só o necessário para abrir a página offline. Os dados (data/*.json) entram no
   cache sob demanda, quando o usuário realmente os consulta. */
const CORE = [
  "./",
  "./index.html",
  "assets/styles.css?v=" + VERSION,
  "assets/app.js?v=" + VERSION,
  "assets/fonts/plus-jakarta-sans-latin.woff2",
  "site.webmanifest",
  "favicon.ico",
  "favicon.svg",
  "apple-touch-icon.png",
  "android-chrome-192x192.png",
  "android-chrome-512x512.png",
  "logo.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== SHELL && key !== DATA).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(networkFirst(req, SHELL, "./"));
    return;
  }
  if (url.pathname.includes("/data/")) {
    // O snapshot completo de 5 MB fica fora do cache para não inflar o armazenamento.
    if (url.pathname.endsWith("/classificacao-tributaria.json")) return;
    event.respondWith(networkFirst(req, DATA, null, SHELL));
    return;
  }
  event.respondWith(cacheFirst(req, SHELL));
});

async function networkFirst(req, cacheName, fallbackUrl, extraCacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    let hit = await cache.match(req);
    if (!hit && extraCacheName) {
      const extra = await caches.open(extraCacheName);
      hit = await extra.match(req);
    }
    if (hit) return hit;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return new Response("Sem conexão e sem cópia em cache.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) cache.put(req, res.clone());
  return res;
}
