(() => {
  "use strict";

  // La PWA concerne le navigateur uniquement : Android/Windows natifs gardent leur moteur local.
  if (window.LLINK_PLATFORM?.isNative) return;

  const standalone = () =>
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const isIOS = () =>
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  let deferredPrompt = null;
  let helpPanel = null;

  const button = document.createElement("button");
  button.id = "llink-pwa-install";
  button.type = "button";
  button.textContent = "Installer Llink";
  button.setAttribute("aria-label", "Installer Llink sur cet appareil");
  button.hidden = standalone();
  button.style.cssText = [
    "position:fixed", "right:16px", "bottom:calc(env(safe-area-inset-bottom, 0px) + 86px)",
    "z-index:100000", "border:1px solid rgba(255,255,255,.22)", "border-radius:999px",
    "padding:12px 17px", "background:#f5f5f7", "color:#17171a",
    "font:700 13px/1.2 system-ui,sans-serif", "box-shadow:0 8px 24px rgba(0,0,0,.28)",
    "cursor:pointer", "max-width:calc(100vw - 32px)"
  ].join(";");

  function installInstructions() {
    if (isIOS()) return "Sur iPhone ou iPad : ouvre Llink dans Safari, touche Partager, puis « Sur l’écran d’accueil » et confirme.";
    const ua = navigator.userAgent;
    if (/Android/i.test(ua)) return "Sur Android : ouvre le menu ⋮ de Chrome ou Edge, puis choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».";
    if (/Edg\//i.test(ua)) return "Dans Microsoft Edge : ouvre le menu ⋯, choisis « Applications », puis « Installer ce site comme application ».";
    if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)) return "Dans Safari sur Mac : ouvre le menu Fichier, puis « Ajouter au Dock ».";
    if (/Chrome|Chromium/i.test(ua)) return "Dans Chrome : utilise l’icône Installer à droite de la barre d’adresse, ou ouvre le menu ⋮ et choisis l’option « Installer la page comme application ».";
    return "Ouvre le menu de ton navigateur et recherche « Installer l’application » ou « Ajouter à l’écran d’accueil ». Chrome et Edge ainsi que Safari sur iPhone proposent cette installation.";
  }

  function showInstallHelp(message) {
    if (!document.body) return;
    if (!helpPanel) {
      helpPanel = document.createElement("div");
      helpPanel.id = "llink-pwa-install-help";
      helpPanel.setAttribute("role", "status");
      helpPanel.setAttribute("aria-live", "polite");
      helpPanel.style.cssText = [
        "position:fixed", "right:16px", "bottom:calc(env(safe-area-inset-bottom, 0px) + 142px)",
        "z-index:100001", "width:min(340px,calc(100vw - 32px))", "padding:15px",
        "border:1px solid #44444d", "border-radius:16px", "background:#1e1f20", "color:#f5f5f7",
        "box-shadow:0 12px 36px rgba(0,0,0,.4)", "font:500 13px/1.55 system-ui,sans-serif"
      ].join(";");
      const text = document.createElement("p");
      text.id = "llink-pwa-install-help-text";
      text.style.cssText = "margin:0";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Fermer";
      close.style.cssText = "display:block;margin:12px 0 0 auto;padding:6px 10px;border:0;border-radius:8px;background:#ffffff1c;color:#fff;font:700 12px system-ui,sans-serif;cursor:pointer";
      close.addEventListener("click", () => { helpPanel.hidden = true; });
      helpPanel.append(text, close);
      document.body.appendChild(helpPanel);
    }
    helpPanel.querySelector("#llink-pwa-install-help-text").textContent = message || installInstructions();
    helpPanel.hidden = false;
  }

  function attachButton() {
    if (document.body && !button.isConnected) document.body.appendChild(button);
  }
  if (document.body) attachButton();
  else document.addEventListener("DOMContentLoaded", attachButton, { once: true });

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredPrompt = event;
    if (!standalone()) button.hidden = false;
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    button.hidden = true;
    if (helpPanel) helpPanel.hidden = true;
  });

  button.addEventListener("click", async () => {
    if (deferredPrompt) {
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === "accepted") {
          button.hidden = true;
          if (helpPanel) helpPanel.hidden = true;
        } else {
          showInstallHelp("Installation non terminée. " + installInstructions());
        }
      } catch (error) {
        showInstallHelp(installInstructions());
      }
      return;
    }
    showInstallHelp(installInstructions());
  });

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(error => {
      console.warn("[Llink PWA] Enregistrement du service worker impossible.", error);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", registerServiceWorker, { once: true });
  } else {
    registerServiceWorker();
  }
})();