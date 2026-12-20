(() => {
  "use strict";

  const platform = window.LLINK_PLATFORM || {};
  const invoke = window.__TAURI__?.core?.invoke;

  function bytesFromGiB(value) {
    return Number.isFinite(value) && value > 0 ? Math.round(value * 1024 * 1024 * 1024) : null;
  }

  async function getDeviceCapabilities() {
    if (platform.isTauri && typeof invoke === "function") {
      return invoke("llink_get_device_capabilities");
    }

    const memory = Number(navigator.deviceMemory || 0);
    return {
      source: "browser-estimate",
      operatingSystem: navigator.platform || "Inconnu",
      architecture: "Non exposée par le navigateur",
      cpuName: "Processeur non détaillé par le navigateur",
      logicalCores: Number(navigator.hardwareConcurrency || 0) || null,
      physicalCores: null,
      totalRamBytes: bytesFromGiB(memory),
      availableRamBytes: null,
      gpus: [],
      gpuDetectionAvailable: false,
      modelStorageReady: false,
      modelStorageUsedBytes: 0,
      modelStorageFreeBytes: null,
      modelStorageMessage: "Les informations natives sont disponibles dans l'application de bureau Llink."
    };
  }

  async function refresh() {
    const capabilities = await getDeviceCapabilities();
    const snapshot = {
      ...capabilities,
      checkedAt: new Date().toISOString(),
      isTauri: platform.isTauri === true,
      isNative: platform.isNative === true,
      online: navigator.onLine
    };
    window.dispatchEvent(new CustomEvent("llink-device-capabilities", { detail: snapshot }));
    return snapshot;
  }

  window.LlinkLocalEngine = Object.freeze({
    version: 1,
    isTauri: platform.isTauri === true,
    getDeviceCapabilities,
    refresh
  });
})();