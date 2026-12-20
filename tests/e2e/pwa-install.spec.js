const { test, expect } = require("@playwright/test");

async function mockWebDependencies(page) {
  await page.route("https://cdn.tailwindcss.com", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.tailwind=window.tailwind||{};"
  }));
  await page.route("https://unpkg.com/lucide@1.70.0/dist/umd/lucide.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.lucide={createIcons:function(){}};"
  }));
  await page.route("https://unpkg.com/dexie@4.4.7/dist/dexie.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.Dexie=function(){};"
  }));
  await page.route("https://cdn.jsdelivr.net/npm/marked@18.1.2/lib/marked.umd.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.marked=function(){};"
  }));
  await page.route("https://cdn.jsdelivr.net/npm/dompurify@3.4.17/dist/purify.min.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.DOMPurify={sanitize:function(value){return value;}};"
  }));
  await page.route("https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "export const initializeApp=(config)=>({config}); export const getApps=()=>[]; export const getApp=()=>({});"
  }));
  await page.route("https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "export const getAuth=()=>({currentUser:null}); export const signInWithPopup=async()=>null; export const signInWithCustomToken=async()=>({user:{uid:'pwa-test'}}); export class GoogleAuthProvider{}; export const onAuthStateChanged=(auth,cb)=>{Promise.resolve().then(()=>cb(null));return ()=>{};}; export const signOut=async()=>{};"
  }));
}

test("Llink Web est installable sans mettre les données de compte en cache", async ({ page }) => {
  await mockWebDependencies(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#llink-pwa-install")).toBeVisible();

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "./manifest.webmanifest");
  const manifestResponse = await page.request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json();
  expect(manifest.name).toContain("Llink");
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("./");
  expect(manifest.icons.some(icon => icon.sizes === "192x192" && icon.type === "image/png")).toBe(true);
  expect(manifest.icons.some(icon => icon.sizes === "512x512" && icon.type === "image/png")).toBe(true);
  expect((await page.request.get("/pwa-icon-192.png")).ok()).toBe(true);
  expect((await page.request.get("/pwa-icon-512.png")).ok()).toBe(true);

  const pwa = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const cache = await caches.open("llink-pwa-shell-v3");
    const cachedUrls = (await cache.keys()).map(request => new URL(request.url).pathname);
    return {
      scope: registration.scope,
      cachedUrls,
      hasOfflineScreen: cachedUrls.some(path => path.endsWith("/offline.html")),
      hasManifest: cachedUrls.some(path => path.endsWith("/manifest.webmanifest")),
      hasPngIcons: cachedUrls.some(path => path.endsWith("/pwa-icon-192.png")) && cachedUrls.some(path => path.endsWith("/pwa-icon-512.png")),
      cachesApplication: cachedUrls.some(path => /(?:index\.html|workspace\.js|workspace\.css|\/api\/|\/history\/)/i.test(path))
    };
  });

  expect(pwa.scope).toBe("http://127.0.0.1:4173/");
  expect(pwa.hasOfflineScreen).toBe(true);
  expect(pwa.hasManifest).toBe(true);
  expect(pwa.hasPngIcons).toBe(true);
  expect(pwa.cachesApplication).toBe(false);

  // Une seconde navigation rend le service worker contrôleur de la page.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.context().setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#llink-offline")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Llink est hors connexion" })).toBeVisible();
  await expect(page.locator("#llink-offline .note")).toContainText("compte CRYPT ou Google");
  await page.context().setOffline(false);
});