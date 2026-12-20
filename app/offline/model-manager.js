(() => {
  "use strict";

  let registryPromise = null;

  async function getRegistry() {
    if (!registryPromise) {
      registryPromise = fetch("./offline/model-registry.json", { cache: "no-store" })
        .then(response => {
          if (!response.ok) throw new Error("Catalogue local indisponible (" + response.status + ").");
          return response.json();
        })
        .catch(error => {
          registryPromise = null;
          throw error;
        });
    }
    return registryPromise;
  }

  function gib(bytes) {
    return Number.isFinite(bytes) && bytes > 0 ? bytes / (1024 ** 3) : null;
  }

  function recommend(device) {
    const total = gib(device?.totalRamBytes);
    const freeDisk = gib(device?.modelStorageFreeBytes);
    let profile;
    if (total === null) {
      profile = {
        id: "unknown",
        label: "Capacité non mesurée",
        advice: "Llink ne peut pas mesurer la RAM depuis ce contexte. Ouvre l'application de bureau pour un diagnostic complet."
      };
    } else if (total >= 16) {
      profile = {
        id: "comfortable",
        label: "Configuration confortable",
        advice: "Garde le modèle léger embarqué comme moteur par défaut. Cet appareil pourra être évalué pour des modèles spécialisés supplémentaires."
      };
    } else if (total >= 8) {
      profile = {
        id: "balanced",
        label: "Configuration équilibrée",
        advice: "Le modèle Q4 embarqué est le meilleur point de départ. Charge un seul grand modèle à la fois."
      };
    } else if (total >= 4) {
      profile = {
        id: "light",
        label: "Configuration légère",
        advice: "Privilégie le modèle embarqué et évite de garder plusieurs moteurs IA en mémoire."
      };
    } else {
      profile = {
        id: "constrained",
        label: "Ressources limitées",
        advice: "Utilise le moteur léger, ferme les applications gourmandes et évite les modèles spécialisés volumineux."
      };
    }

    const warnings = [];
    if (freeDisk !== null && freeDisk < 1) {
      warnings.push("Moins de 1 Go disponible dans l'espace des modèles : ne prévois pas encore d'installation supplémentaire.");
    } else if (freeDisk !== null && freeDisk < 4) {
      warnings.push("L'espace disque est limité pour l'ajout futur de modèles spécialisés.");
    }
    if (device?.modelStorageReady === false) {
      warnings.push(device.modelStorageMessage || "Le dossier de stockage des modèles n'a pas pu être préparé.");
    }

    return { profile, warnings };
  }

  async function getOverview() {
    const [registry, device] = await Promise.all([
      getRegistry(),
      window.LlinkLocalEngine.getDeviceCapabilities()
    ]);
    const recommendation = recommend(device);
    return {
      registry,
      device,
      recommendation,
      resourceManager: window.LlinkResourceManager?.snapshot?.() || null
    };
  }

  window.LlinkModelManager = Object.freeze({
    getRegistry,
    getOverview,
    recommend
  });
})();