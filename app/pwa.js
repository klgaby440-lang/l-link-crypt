(() => {
  "use strict";

  // La PWA concerne le navigateur uniquement : les wrappers Android/Windows gardent leur moteur natif.
  if (window.LLINK_PLATFORM?.isNative) return;

  let deferredInstallPrompt = null;
  let installEntry = null;

  const isStandalone = () =>
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  const isIOS = () =>
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function removeInstallEntry() {
    if (installEntry) installEntry.remove();
    installEntry = null;
  }

  function createInstallEntry() {
    if (isStandalone() || installEntry || (!deferredInstallPrompt && !isIOS())) return;

    const panel = document.querySelector("#settings-modal .settings-panel");
    if (!panel) return;

    const menu = Array.from(panel.children).find((element) =>
      element.classList.contains("space-y-[0.45rem]")
    );
    if (!menu) return;

    const wrapper = document.createElement("div");
    wrapper.id = "llink-pwa-install-entry";
    wrapper.className = "pt-[0.75rem] mt-[0.25rem] border-t border-black/10 dark:border-white/10";

    const button = document.createElement("button");
    button.id = "llink-pwa-install";
    button.type = "button";
    button.className = "w-full flex items-center justify-center gap-[0.65rem] p-[0.75rem] bg-surface-light dark:bg-surface-dark rounded-2xl font-bold hover:brightness-95 transition";
    button.textContent = "Installer Llink sur cet appareil";

    const hint = document.createElement("p");
    hint.id = "llink-pwa-install-hint";
    hint.className = "text-xs text-gray-500 dark:text-gray-400 mt-[0.45rem] leading-relaxed";
    hint.textContent = isIOS()
      ? "Sur iPhone ou iPad, ouvre Llink dans Safari, puis utilise Partager → Sur l’écran d’accueil."
      : "Ajoute Llink à ton écran d’accueil ou à ton bureau pour l’ouvrir dans sa propre fenêtre.";

    button.addEventListener("click", async () => {
      if (isIOS() && !deferredInstallPrompt) {
        hint.textContent = "Dans Safari : touche Partager, puis « Sur l’écran d’accueil » et confirme l’ajout.";
        return;
      }

      if (!deferredInstallPrompt) {
        hint.textContent = "L’installation n’est pas encore proposée par ce navigateur. Consulte son menu pour rechercher « Installer Llink ».";
        return;
      }

      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === "accepted") {
          hint.textContent = "Llink a été ajouté à tes applications.";
        } else {
          hint.textContent = "Installation annulée. Tu peux réessayer depuis le menu du navigateur.";
        }
      } catch (_) {
        hint.textContent = "Le navigateur n’a pas pu démarrer l’installation. Réessaie depuis son menu.";
      }
    });

    wrapper.append(button, hint);
    menu.appendChild(wrapper);
    installEntry = wrapper;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    createInstallEntry();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    removeInstallEntry();
  });

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((error) => {
      console.warn("[Llink PWA] Enregistrement du service worker impossible.", error);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", createInstallEntry, { once: true });
  } else {
    createInstallEntry();
  }
  registerServiceWorker();
})();