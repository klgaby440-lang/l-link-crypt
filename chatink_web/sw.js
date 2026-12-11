const CACHE_NAME = "chatink-shell-v3";
const SHELL = ["./", "./manifest.webmanifest", "./icons/chatink.svg", "./hybrid.js"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("chatink-shell-") && k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Never cache APIs, Firebase, signed URLs or binary files.
  if (url.origin !== self.location.origin) return;
  if (/\/api\//.test(url.pathname) || /\/storage\/|googleapis|firebasestorage/i.test(url.href)) return;
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put("./", response.clone());
        }
        return response;
      } catch {
        return (await caches.match("./")) || new Response("Chat Ink est hors ligne. Reconnecte-toi pour accéder à tes messages.", {
          status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
  }
});
