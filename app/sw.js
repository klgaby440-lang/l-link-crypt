const CACHE_NAME = "llink-pwa-shell-v2";
const OFFLINE_URL = new URL("./offline.html", self.registration.scope).href;
const INSTALL_ASSETS = [
  "./offline.html",
  "./manifest.webmanifest",
  "./pwa-icon.svg",
  "./pwa-icon-180.png",
  "./pwa-icon-192.png",
  "./pwa-icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(INSTALL_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith("llink-pwa-shell-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Les endpoints et les flux de données ne passent jamais par le cache PWA.
  if (/\/(?:api|auth|storage|upload|uploads)(?:\/|$)/i.test(url.pathname)) return;

  // On ne met pas en cache l'application, les scripts, les conversations ou les réponses.
  // En ligne, chaque navigation utilise le serveur ; hors ligne, seule la page neutre est servie.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offlinePage = await caches.match(OFFLINE_URL);
        return offlinePage || new Response(
          "Llink est hors connexion. Reconnecte-toi pour continuer.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
        );
      })
    );
  }
});