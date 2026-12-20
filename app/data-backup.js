(() => {
  "use strict";

  const DB = () => window.LLINK_DB;
  const BACKUP_FORMAT = "llink-complete-personal-data-backup";
  const BACKUP_VERSION = 2;
  const SAFE_LOCAL_SETTINGS = [
    "llink_prefs",
    "llink_memory",
    "llink_workspace",
    "llink_theme",
    "llink_fs",
    "llink_accent",
    "llink_reduce_motion",
    "llink_sync",
    "llink_ads",
    "llink_notif",
    "llink_auto_export"
  ];

  function currentUser() {
    return window.auth && window.auth.currentUser ? window.auth.currentUser : null;
  }

  function isOwnedBy(record, uid) {
    if (!record || typeof record !== "object") return false;
    if (!Object.prototype.hasOwnProperty.call(record, "ownerUid")) return true;
    const owner = record.ownerUid;
    return owner == null || owner === "" || owner === "local" || owner === uid;
  }

  function encodeBase64(bytes) {
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  async function serializeValue(value, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "bigint") return value.toString();
    if (value instanceof Date) return { $type: "date", value: value.toISOString() };

    if (typeof Blob !== "undefined" && value instanceof Blob) {
      const bytes = new Uint8Array(await value.arrayBuffer());
      return {
        $type: "blob",
        mime_type: value.type || "application/octet-stream",
        size: value.size,
        name: typeof value.name === "string" ? value.name : null,
        last_modified: typeof value.lastModified === "number" ? value.lastModified : null,
        encoding: "base64",
        data: encodeBase64(bytes)
      };
    }

    if (value instanceof ArrayBuffer) {
      return {
        $type: "arraybuffer",
        encoding: "base64",
        data: encodeBase64(new Uint8Array(value))
      };
    }

    if (ArrayBuffer.isView(value)) {
      return {
        $type: "typed-array",
        constructor: value.constructor && value.constructor.name || "Uint8Array",
        encoding: "base64",
        data: encodeBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      };
    }

    if (Array.isArray(value)) {
      return Promise.all(value.map(item => serializeValue(item, seen)));
    }

    if (typeof value === "object") {
      if (seen.has(value)) return "[Circular]";
      seen.add(value);
      const result = {};
      for (const [key, item] of Object.entries(value)) {
        if (typeof item === "function") continue;
        result[key] = await serializeValue(item, seen);
      }
      seen.delete(value);
      return result;
    }

    return String(value);
  }

  async function collectLocalData(db, uid) {
    const tables = {};
    const counts = {};
    const tableNames = db.tables.map(table => table.name);
    const raw = {};

    for (const table of db.tables) {
      raw[table.name] = await table.toArray();
    }

    const chats = (raw.chats || []).filter(chat => {
      if (!uid) return !chat.ownerUid;
      // Ne pas attribuer silencieusement des conversations sans propriétaire
      // à un compte différent sur un appareil partagé.
      return chat.ownerUid === uid;
    });
    const chatIds = new Set(chats.map(chat => chat.id));
    const workFiles = (raw.workFiles || []).filter(file => isOwnedBy(file, uid));
    const workFileIds = new Set(workFiles.map(file => file.id));
    const related = {
      chats,
      msgs: (raw.msgs || []).filter(message => chatIds.has(message.chatId)),
      deletedChats: uid
        ? (raw.deletedChats || []).filter(item => item.uid === uid)
        : [],
      pendingChatSync: uid
        ? (raw.pendingChatSync || []).filter(item => item.uid === uid)
        : [],
      workProjects: (raw.workProjects || []).filter(item => isOwnedBy(item, uid)),
      workFiles,
      workFileVersions: (raw.workFileVersions || []).filter(item => workFileIds.has(item.fileId)),
      plannerTasks: (raw.plannerTasks || []).filter(item => isOwnedBy(item, uid)),
      libraryFolders: (raw.libraryFolders || []).filter(item => isOwnedBy(item, uid)),
      libraryAssets: (raw.libraryAssets || []).filter(item => isOwnedBy(item, uid))
    };

    const known = new Set(Object.keys(related));
    // Les futures tables seront sauvegardées elles aussi. Les tables connues
    // liées à un propriétaire restent filtrées par UID.
    for (const name of tableNames) {
      if (known.has(name)) continue;
      const rows = raw[name] || [];
      related[name] = rows.filter(row => isOwnedBy(row, uid));
    }

    for (const [name, rows] of Object.entries(related)) {
      tables[name] = await serializeValue(rows);
      counts[name] = rows.length;
    }

    const preferences = {};
    for (const key of SAFE_LOCAL_SETTINGS) {
      try {
        const value = localStorage.getItem(key);
        if (value !== null) preferences[key] = value;
      } catch (_) {
        // Les navigateurs peuvent restreindre le stockage local.
      }
    }

    return {
      tables,
      preferences,
      counts,
      excluded_unassigned_conversations: uid
        ? (raw.chats || []).filter(chat => !chat.ownerUid).length
        : 0
    };
  }

  function downloadJson(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return blob.size;
  }

  async function exportPersonalBackup() {
    const db = DB();
    if (!db) throw new Error("La base locale Llink n'est pas encore initialisée.");
    const user = currentUser();
    const uid = user ? user.uid : null;
    const local = await collectLocalData(db, uid);

    let cloud = null;
    let cloudError = null;
    if (user) {
      try {
        const response = await fetch((window.LLINK_SERVER_URL || window.SERVER_URL) + "/api/data/export", {
          method: "GET",
          headers: await window.llinkAuthHeaders(),
          cache: "no-store"
        });
        if (!response.ok) {
          const detail = await response.json().catch(() => ({}));
          throw new Error(detail.detail || ("Export cloud HTTP " + response.status));
        }
        cloud = await response.json();
      } catch (error) {
        cloudError = error && error.message ? error.message : "Le cloud est indisponible.";
      }
    }

    const payload = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exported_at: new Date().toISOString(),
      account: user ? { email: user.email || null, uid: uid } : null,
      device: {
        database: "LlinkDB",
        database_version: db.verno,
        tables: local.tables,
        preferences: local.preferences
      },
      cloud,
      manifest: {
        local_record_counts: local.counts,
        local_records_excluded_without_account_owner: local.excluded_unassigned_conversations,
        cloud_included: cloud !== null,
        cloud_error: cloudError,
        binary_assets: "Les Blobs, ArrayBuffers et tableaux typés sont encodés en base64.",
        training_dataset: "Cette sauvegarde personnelle n'est pas un consentement à la collecte d'entraînement."
      }
    };

    const date = new Date().toISOString().slice(0, 10);
    const size = downloadJson(payload, "Llink_Sauvegarde_" + date + ".json");
    const mb = (size / 1024 / 1024).toFixed(2);
    let message = "Sauvegarde téléchargée (" + mb + " Mo).";
    if (!user) {
      message += "\n\nSeules les données locales sans propriétaire de compte ont été incluses. Connecte-toi pour sauvegarder aussi le cloud.";
    } else if (cloudError) {
      message += "\n\nAttention : le cloud n'a pas pu être inclus (" + cloudError + "). Le fichier contient les données locales accessibles.";
    } else {
      message += "\n\nDonnées locales et cloud du compte incluses.";
    }
    if (local.excluded_unassigned_conversations) {
      message += "\n\n" + local.excluded_unassigned_conversations +
        " conversation(s) locales sans compte associé n'ont pas été incluses afin d'éviter de mélanger les données de plusieurs comptes sur cet appareil.";
    }
    window.alert(message);
    return { size, cloudIncluded: cloud !== null, localCounts: local.counts };
  }

  window.exportLlinkDataJSON = exportPersonalBackup;
  // Alias temporaire pour compatibilité avec les anciens boutons ; il s'agit d'une
  // sauvegarde personnelle, jamais d'une contribution au dataset d'entraînement.
  window.exportDatasetJSON = exportPersonalBackup;

  // Une connexion retrouvée déclenche la reprise de la file de sauvegarde.
  window.addEventListener("online", () => {
    if (window.flushPendingChatSyncs && currentUser() && window.isLoggedIn) {
      window.flushPendingChatSyncs().catch(error =>
        console.warn("[Llink Backup] Reprise cloud reportée :", error)
      );
    }
  });

  window.addEventListener("llink-auth-state-changed", () => {
    if (window.flushPendingChatSyncs && currentUser() && window.isLoggedIn && navigator.onLine) {
      window.flushPendingChatSyncs().catch(error =>
        console.warn("[Llink Backup] Synchronisation après connexion reportée :", error)
      );
    }
  });

  window.LLINK_DATA_BACKUP = Object.freeze({
    export: exportPersonalBackup,
    flushPending: () => window.flushPendingChatSyncs
      ? window.flushPendingChatSyncs()
      : Promise.resolve({ queued: 0, synced: 0 })
  });
})();