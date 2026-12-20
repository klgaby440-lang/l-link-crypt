(() => {
  "use strict";

  if (window.LLINK_PLATFORM?.isTauri !== true) return;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
  const formatBytes = bytes => {
    if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "Non disponible";
    const value = Number(bytes);
    const units = ["o", "Ko", "Mo", "Go", "To"];
    const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    return (value / Math.pow(1024, index)).toFixed(index > 1 ? 1 : 0) + " " + units[index];
  };
  const formatRam = bytes => {
    const value = Number(bytes);
    return Number.isFinite(value) && value > 0 ? (value / (1024 ** 3)).toFixed(1) + " Go" : "Non mesurée";
  };
  const icon = name => '<i data-lucide="' + name + '"></i>';

  function injectStyles() {
    if (document.getElementById("ll-device-center-styles")) return;
    const style = document.createElement("style");
    style.id = "ll-device-center-styles";
    style.textContent = `
      .ll-device-shell{display:flex;flex-direction:column;gap:13px;color:var(--llink-panel-text,inherit)}
      .ll-device-intro{font-size:12px;line-height:1.55;color:#77736b}
      .dark .ll-device-intro{color:#aaa9a4}
      .ll-device-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      .ll-device-stat,.ll-device-card{border:1px solid var(--llink-panel-border,#8884);background:var(--llink-panel-bg,rgba(128,128,128,.05));border-radius:15px;padding:12px;min-width:0}
      .ll-device-stat-head{display:flex;align-items:center;gap:7px;font-size:11px;color:#77736b;margin-bottom:7px}
      .dark .ll-device-stat-head{color:#aaa9a4}
      .ll-device-stat-head svg{width:15px;height:15px}
      .ll-device-stat-value{font-size:15px;font-weight:750;overflow-wrap:anywhere}
      .ll-device-stat-sub{font-size:10px;color:#89857d;margin-top:4px}
      .ll-device-section-title{font-size:12px;font-weight:800;letter-spacing:.04em;margin:3px 0 8px}
      .ll-device-reco{border:1px solid #b8a98d;background:rgba(180,157,118,.09);border-radius:16px;padding:13px}
      .dark .ll-device-reco{border-color:#635744;background:rgba(180,157,118,.08)}
      .ll-device-row{display:flex;align-items:flex-start;gap:9px}
      .ll-device-row svg{width:18px;height:18px;flex:0 0 18px;margin-top:1px}
      .ll-device-model-title{font-size:13px;font-weight:750}
      .ll-device-copy{font-size:11px;line-height:1.5;color:#77736b;margin-top:4px;overflow-wrap:anywhere}
      .dark .ll-device-copy{color:#aaa9a4}
      .ll-device-status{display:inline-flex;align-items:center;border-radius:999px;padding:4px 8px;font-size:10px;font-weight:700;background:rgba(100,100,100,.1);margin-top:8px}
      .ll-device-status.ready{background:rgba(43,147,91,.12);color:#248052}
      .dark .ll-device-status.ready{color:#7dd6a7}
      .ll-device-warning{border:1px solid rgba(198,146,61,.45);background:rgba(198,146,61,.09);border-radius:12px;padding:10px;font-size:11px;line-height:1.45}
      .ll-device-action{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--llink-panel-border,#8884);border-radius:999px;padding:9px 12px;font-size:11px;font-weight:700}
      .ll-device-action svg{width:14px;height:14px}
      .ll-device-section{display:flex;flex-direction:column;gap:8px}
      .ll-device-gpu{font-size:11px;line-height:1.45;color:#77736b}
      .dark .ll-device-gpu{color:#aaa9a4}
      .ll-device-empty{font-size:12px;color:#77736b;padding:10px 0}
      @media(max-width:390px){.ll-device-grid{grid-template-columns:1fr 1fr}.ll-device-stat{padding:10px}.ll-device-stat-value{font-size:13px}}
    `;
    document.head.appendChild(style);
  }

  function addEntry() {
    const modal = document.getElementById("settings-modal");
    const container = modal && Array.from(modal.querySelectorAll(".settings-panel > div")).find(node => node.classList.contains("space-y-[0.45rem]"));
    if (!container || document.getElementById("llink-device-center-entry")) return;

    const heading = Array.from(container.children).find(node => node.classList.contains("hub-section-label"));
    const button = document.createElement("button");
    button.id = "llink-device-center-entry";
    button.type = "button";
    button.className = "w-full flex items-center gap-[0.65rem] p-[0.65rem] bg-surface-light dark:bg-surface-dark rounded-2xl font-bold hover:brightness-95 transition";
    button.innerHTML = icon("laptop") + '<span>Appareil & modèles IA</span><span style="margin-left:auto;opacity:.55">›</span>';
    button.addEventListener("click", () => {
      if (typeof window.openSettings === "function") window.openSettings("panel-device-center");
      const title = modal.querySelector(".settings-panel h3");
      if (title) title.textContent = "Appareil & modèles";
      loadPanel();
    });
    if (heading?.nextSibling) container.insertBefore(button, heading.nextSibling);
    else container.prepend(button);

    const panel = document.createElement("div");
    panel.id = "panel-device-center";
    panel.className = "hidden";
    panel.innerHTML = '<div class="ll-device-shell"><div class="ll-device-intro">Diagnostic local de cet ordinateur, stockage des modèles et recommandations indicatives basées sur ses ressources.</div><div id="ll-device-content"><div class="ll-device-empty">Analyse de l’appareil…</div></div><div style="display:flex;justify-content:flex-end"><button id="ll-device-refresh" type="button" class="ll-device-action">' + icon("refresh-cw") + ' Actualiser le diagnostic</button></div><div class="ll-device-intro">Les modèles spécialisés ne seront proposés au téléchargement qu’après validation de leur qualité, de leur compatibilité et de leur licence.</div></div>';
    container.appendChild(panel);
    panel.querySelector("#ll-device-refresh").addEventListener("click", loadPanel);
    if (window.lucide?.createIcons) window.lucide.createIcons();
  }

  function render(overview) {
    const target = document.getElementById("ll-device-content");
    if (!target) return;
    const { device, registry, recommendation } = overview;
    const ram = formatRam(device.totalRamBytes);
    const gpuList = Array.isArray(device.gpus) ? device.gpus : [];
    const gpuLine = !device.gpuDetectionAvailable
      ? "La détection GPU n’est pas disponible sur ce système."
      : (gpuList.length
        ? gpuList.map(gpu => esc([gpu.vendor, gpu.model].filter(Boolean).join(" · ") || "GPU détecté")).join("<br>")
        : "Aucun GPU dédié ou intégré n’a été retourné par le système.");
    const storageSummary = device.modelStorageReady
      ? formatBytes(device.modelStorageFreeBytes) + " libres · " + formatBytes(device.modelStorageUsedBytes) + " utilisés par les modèles"
      : esc(device.modelStorageMessage || "Stockage local indisponible");
    const modelCards = (registry.models || []).map(model => {
      const ready = model.status === "bundled";
      return '<div class="ll-device-card"><div class="ll-device-row">' + icon(ready ? "package-check" : "package") +
        '<div style="min-width:0;flex:1"><div class="ll-device-model-title">' + esc(model.name) + '</div><div class="ll-device-copy">Rôle : ' + esc(model.role) + ' · ' + esc(model.quantization || "Quantification non précisée") + '</div><div class="ll-device-copy">Moteur : ' + esc(model.runtime) + '</div><div class="ll-device-status ' + (ready ? "ready" : "") + '">' + (ready ? "Intégré à l’application" : "À installer") + '</div></div></div><div class="ll-device-copy" style="margin-top:9px">' + esc(model.note || "") + '</div><div class="ll-device-copy">Source : ' + esc(model.repository || "Catalogue Llink") + '</div></div>';
    }).join("");
    const plannedCards = (registry.plannedProfiles || []).map(item =>
      '<div class="ll-device-card"><div class="ll-device-row">' + icon("layers") +
      '<div style="min-width:0"><div class="ll-device-model-title">' + esc(item.name) + '</div><div class="ll-device-copy">' + esc(item.note) + '</div><div class="ll-device-status">Sélection en cours</div></div></div></div>'
    ).join("");
    const warnings = (recommendation.warnings || []).map(message => '<div class="ll-device-warning">' + esc(message) + '</div>').join("");
    const accelerator = "Exécution actuelle : ONNX Runtime Web via WASM sur le CPU. Le GPU détecté est affiché à titre informatif ; l’accélération GPU n’est pas activée dans le moteur actuel.";
    target.innerHTML =
      '<div class="ll-device-grid">' +
        '<div class="ll-device-stat"><div class="ll-device-stat-head">' + icon("cpu") + ' Processeur</div><div class="ll-device-stat-value">' + esc(device.cpuName || "Non identifié") + '</div><div class="ll-device-stat-sub">' + esc(device.logicalCores ?? "—") + ' cœurs logiques</div></div>' +
        '<div class="ll-device-stat"><div class="ll-device-stat-head">' + icon("memory-stick") + ' Mémoire vive</div><div class="ll-device-stat-value">' + esc(ram) + '</div><div class="ll-device-stat-sub">' + esc(formatRam(device.availableRamBytes)) + ' disponibles</div></div>' +
        '<div class="ll-device-stat"><div class="ll-device-stat-head">' + icon("hard-drive") + ' Stockage modèles</div><div class="ll-device-stat-value">' + esc(device.modelStorageReady ? "Prêt" : "À vérifier") + '</div><div class="ll-device-stat-sub">' + storageSummary + '</div></div>' +
        '<div class="ll-device-stat"><div class="ll-device-stat-head">' + icon("monitor") + ' Système</div><div class="ll-device-stat-value">' + esc(device.operatingSystem || "Non identifié") + '</div><div class="ll-device-stat-sub">' + esc([device.operatingSystemVersion, device.architecture].filter(Boolean).join(' · ') || "Architecture inconnue") + '</div></div>' +
      '</div>' +
      '<section class="ll-device-section"><div class="ll-device-section-title">Carte graphique</div><div class="ll-device-card"><div class="ll-device-gpu">' + gpuLine + '</div><div class="ll-device-copy">' + accelerator + '</div></div></section>' +
      '<section class="ll-device-section"><div class="ll-device-section-title">Conseil pour cet appareil</div><div class="ll-device-reco"><div class="ll-device-model-title">' + esc(recommendation.profile.label) + '</div><div class="ll-device-copy">' + esc(recommendation.profile.advice) + '</div><div class="ll-device-status ready">Modèle de base conseillé : SmolLM Q4</div></div>' + warnings + '</section>' +
      '<section class="ll-device-section"><div class="ll-device-section-title">Modèle disponible</div>' + (modelCards || '<div class="ll-device-empty">Aucun modèle répertorié.</div>') + '</section>' +
      '<section class="ll-device-section"><div class="ll-device-section-title">Modèles spécialisés à évaluer</div>' + (plannedCards || '<div class="ll-device-empty">Aucun profil défini.</div>') + '</section>';
    if (window.lucide?.createIcons) window.lucide.createIcons();
  }

  let loading = false;
  async function loadPanel() {
    if (loading) return;
    loading = true;
    const target = document.getElementById("ll-device-content");
    if (target) target.innerHTML = '<div class="ll-device-empty">Analyse de l’appareil et du stockage…</div>';
    const button = document.getElementById("ll-device-refresh");
    if (button) button.disabled = true;
    try {
      const overview = await window.LlinkModelManager.getOverview();
      render(overview);
    } catch (error) {
      if (target) target.innerHTML = '<div class="ll-device-warning">' + esc(error?.message || "Impossible de lire les informations de l’appareil.") + '</div>';
    } finally {
      loading = false;
      if (button) button.disabled = false;
    }
  }

  function init() {
    injectStyles();
    addEntry();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();