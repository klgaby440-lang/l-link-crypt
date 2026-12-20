# Mises à jour automatiques Llink

## Android — Capacitor Live Update

Llink embarque `@capawesome/capacitor-live-update` 8.x, compatible avec Capacitor 8. Les bundles sont auto-hébergés dans les assets des GitHub Releases : `Llink-Android-LiveUpdate.zip`, son checksum SHA-256 et sa signature RSA.

La clé publique RSA correspondante est déjà intégrée dans `capacitor/capacitor.config.json`. La clé privée ne doit jamais être commitée.

1. Télécharge le fichier privé PEM transmis séparément dans cette conversation.
2. Dans GitHub, ouvre le dépôt `klgaby440-lang/l-link-crypt`, puis **Settings → Secrets and variables → Actions → New repository secret**.
3. Ajoute un secret nommé `CAPACITOR_LIVE_UPDATE_PRIVATE_KEY` et colle le contenu intégral du PEM.
4. Les releases taguées `vX.Y.Z` déclenchent la création de l'APK et, si le secret est disponible, d'un bundle ZIP OTA signé accompagné du checksum et de la signature.
5. L'app vérifie la dernière GitHub Release avec Internet, compare le tag au bundle actif/en attente, télécharge uniquement si nécessaire et vérifie l'intégrité et l'authenticité avant d'appliquer le bundle. Le mécanisme `ready()` permet de revenir au bundle natif si le nouveau bundle ne démarre pas correctement.

**Taille et compatibilité :** le ZIP OTA inclut volontairement tout le dossier `app/`, notamment le modèle ONNX local, pour préserver le fonctionnement hors ligne. Le fichier sera donc lourd (modèle d'environ 181 Mo). Live Update est destiné aux changements HTML/CSS/JavaScript compatibles avec les plugins natifs déjà installés. Toute modification native, plugin Capacitor ou permission Android doit encore être livrée dans un nouvel APK.

## Windows — Tauri Updater

Le projet inclut `tauri-plugin-updater`, `tauri-plugin-process`, les permissions frontend et la génération du manifeste statique :

`https://github.com/klgaby440-lang/l-link-crypt/releases/latest/download/latest.json`

L'activation automatique est volontairement bloquée tant que la paire de signature Tauri n'a pas été créée. Cette clé est au format Tauri/minisign et elle est distincte de la clé RSA Android.

Depuis le dossier `desktop/`, sur un poste disposant de Node.js :

```powershell
npm install
npx tauri signer generate -- -w "$HOME/.tauri/llink-windows.key"
```

La commande affiche la clé publique : copie-la dans `plugins.updater.pubkey` de `desktop/src-tauri/tauri.conf.json`. Conserve le fichier privé dans un gestionnaire de secrets et ajoute son contenu comme secret GitHub Actions `TAURI_SIGNING_PRIVATE_KEY`. Si tu as protégé la clé, ajoute aussi `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Après configuration des deux clés (publique dans le dépôt, privée dans le secret GitHub), passe `AUTO_UPDATE_ENABLED` à `true` dans `scripts/tauri-updater-entry.js`. Les tags de release Windows doivent être SemVer et correspondre exactement à la version de `desktop/src-tauri/tauri.conf.json` et de `desktop/src-tauri/Cargo.toml`. Le workflow produira le bundle NSIS signé et `latest.json`. Le mode Windows `passive` affiche une progression et installe sans étape supplémentaire.

**Migration Windows :** l'installeur actuel Inno Setup et le nouveau format NSIS de Tauri sont deux installateurs différents. Pour le premier cycle d'auto-mise à jour Tauri, les installations Inno existantes devront installer une première fois le package NSIS signé. Elles ne sont pas migrées silencieusement.

## Sécurité et limites

- Ne publie jamais de clé privée dans Git ou dans un artefact public.
- Ne réutilise pas la clé RSA Capacitor comme clé Tauri.
- Un échec réseau, checksum ou signature doit conserver la version actuellement installée.
- L'OTA Android ne remplace pas la publication native quand une modification touche aux plugins ou au code natif.
