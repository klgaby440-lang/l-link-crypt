import { LiveUpdate } from "@capawesome/capacitor-live-update";

const REPOSITORY = "klgaby440-lang/l-link-crypt";
const RELEASE_API = "https://api.github.com/repos/" + REPOSITORY + "/releases/latest";
const ZIP_ASSET = "Llink-Android-LiveUpdate.zip";
const CHECKSUM_ASSET = ZIP_ASSET + ".sha256";
const SIGNATURE_ASSET = ZIP_ASSET + ".sig";
const MIN_CHECK_INTERVAL_MS = 15 * 60 * 1000;

let readyPromise;
let lastCheckAt = 0;
let checkingPromise = null;

function isAndroidNative() {
  return !!(window.LLINK_PLATFORM?.isCapacitor &&
    window.Capacitor?.getPlatform?.() === "android");
}

function getAsset(assets, name) {
  return (Array.isArray(assets) ? assets : []).find(asset => asset && asset.name === name) || null;
}

async function ready() {
  if (!readyPromise) {
    readyPromise = LiveUpdate.ready().then(result => {
      if (result?.rollback) {
        console.warn("[Llink Live Update] Le bundle précédent a été annulé automatiquement.");
      }
      return result;
    }).catch(error => {
      console.warn("[Llink Live Update] Le signal ready() a échoué :", error);
      return null;
    });
  }
  return readyPromise;
}

async function checkForUpdates(options = {}) {
  if (!isAndroidNative() || !navigator.onLine) return { updated: false, reason: "offline-or-not-android" };
  const now = Date.now();
  if (!options.force && now - lastCheckAt < MIN_CHECK_INTERVAL_MS) {
    return { updated: false, reason: "recent-check" };
  }
  if (checkingPromise) return checkingPromise;

  checkingPromise = (async () => {
    await ready();
    lastCheckAt = Date.now();

    const response = await fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store"
    });
    if (!response.ok) throw new Error("GitHub Releases HTTP " + response.status);
    const release = await response.json();
    const bundleId = String(release?.tag_name || "").trim();
    if (!bundleId || !/^[A-Za-z0-9._-]{1,80}$/.test(bundleId)) {
      throw new Error("Identifiant de mise à jour Android invalide.");
    }

    const zip = getAsset(release.assets, ZIP_ASSET);
    const checksumAsset = getAsset(release.assets, CHECKSUM_ASSET);
    const signatureAsset = getAsset(release.assets, SIGNATURE_ASSET);
    if (!zip || !checksumAsset || !signatureAsset) {
      return { updated: false, reason: "release-has-no-signed-android-bundle" };
    }

    const current = await LiveUpdate.getCurrentBundle();
    const next = await LiveUpdate.getNextBundle();
    if (bundleId === current?.bundleId || bundleId === next?.bundleId) {
      return { updated: false, reason: "already-current-or-pending", bundleId };
    }

    const [checksumResponse, signatureResponse] = await Promise.all([
      fetch(checksumAsset.browser_download_url, { cache: "no-store" }),
      fetch(signatureAsset.browser_download_url, { cache: "no-store" })
    ]);
    if (!checksumResponse.ok || !signatureResponse.ok) {
      throw new Error("Impossible de récupérer les métadonnées de signature Android.");
    }
    const checksum = (await checksumResponse.text()).trim().split(/\s+/)[0];
    const signature = (await signatureResponse.text()).trim();
    if (!/^[a-f0-9]{64}$/i.test(checksum) || !signature) {
      throw new Error("Checksum ou signature de mise à jour invalide.");
    }

    await LiveUpdate.downloadBundle({
      artifactType: "zip",
      bundleId,
      checksum,
      signature,
      url: zip.browser_download_url
    });
    await LiveUpdate.setNextBundle({ bundleId });
    window.dispatchEvent(new CustomEvent("llink-live-update-ready", { detail: { bundleId } }));
    await LiveUpdate.reload();
    return { updated: true, bundleId };
  })().catch(error => {
    console.warn("[Llink Live Update] Vérification différée :", error);
    return { updated: false, reason: "check-failed", error: String(error?.message || error) };
  }).finally(() => {
    checkingPromise = null;
  });

  return checkingPromise;
}

window.LLINK_CAPACITOR_LIVE_UPDATE = Object.freeze({
  ready,
  check: checkForUpdates
});

function scheduleCheck() {
  void ready().then(() => {
    window.setTimeout(() => void checkForUpdates(), 5000);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", scheduleCheck, { once: true });
} else {
  scheduleCheck();
}

window.addEventListener("online", () => void checkForUpdates());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void checkForUpdates();
});
