import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

const AUTO_UPDATE_ENABLED = __LLINK_TAURI_UPDATER_ENABLED__;
const MIN_CHECK_INTERVAL_MS = 30 * 60 * 1000;
let lastCheckAt = 0;
let activeCheck = null;

async function checkForUpdates(options = {}) {
  if (!window.LLINK_PLATFORM?.isTauri || !navigator.onLine) {
    return { updated: false, reason: "offline-or-not-tauri" };
  }
  if (!AUTO_UPDATE_ENABLED && !options.force) {
    return { updated: false, reason: "tauri-signing-key-not-configured" };
  }
  if (activeCheck) return activeCheck;
  if (!options.force && Date.now() - lastCheckAt < MIN_CHECK_INTERVAL_MS) {
    return { updated: false, reason: "recent-check" };
  }

  activeCheck = (async () => {
    lastCheckAt = Date.now();
    const update = await check({ timeout: 30000 });
    if (!update) return { updated: false, reason: "up-to-date" };

    window.dispatchEvent(new CustomEvent("llink-desktop-update-started", {
      detail: { version: update.version, currentVersion: update.currentVersion }
    }));
    let downloaded = 0;
    await update.downloadAndInstall(event => {
      if (event.event === "Started") {
        downloaded = 0;
        window.dispatchEvent(new CustomEvent("llink-desktop-update-progress", {
          detail: { stage: "started", total: event.data.contentLength || 0, downloaded }
        }));
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength || 0;
        window.dispatchEvent(new CustomEvent("llink-desktop-update-progress", {
          detail: { stage: "downloading", total: null, downloaded }
        }));
      } else if (event.event === "Finished") {
        window.dispatchEvent(new CustomEvent("llink-desktop-update-progress", {
          detail: { stage: "finished", downloaded }
        }));
      }
    });
    await relaunch();
    return { updated: true, version: update.version };
  })().catch(error => {
    console.warn("[Llink Tauri Updater] Vérification différée :", error);
    return { updated: false, reason: "check-failed", error: String(error?.message || error) };
  }).finally(() => {
    activeCheck = null;
  });
  return activeCheck;
}

window.LLINK_TAURI_UPDATER = Object.freeze({ check: checkForUpdates });

function scheduleCheck() {
  if (!AUTO_UPDATE_ENABLED) return;
  window.setTimeout(() => void checkForUpdates(), 8000);
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", scheduleCheck, { once: true });
} else {
  scheduleCheck();
}
window.addEventListener("online", scheduleCheck);
